[CmdletBinding()]
param([ValidateRange(1, 600)][int]$Seconds = 90)

# Keep working when Docker Desktop itself is unresponsive.
$ErrorActionPreference = 'Stop'
$os = Get-CimInstance Win32_OperatingSystem
Write-Output "$($os.Caption) | RAM $([math]::Round($os.TotalVisibleMemorySize / 1MB, 1)) GB | logical CPUs $([Environment]::ProcessorCount)"
Write-Output 'Shares of all host CPUs. Kernel includes interrupts and DPCs. VM includes other workloads.'
Write-Output 'Process names and IDs are displayed without arguments. A dash means unavailable.'
$log = Join-Path $env:LOCALAPPDATA 'Docker\log\vm\init.log'

# Start once while Docker is responsive. The Linux probes run independently
# of the Windows port forward, with a time limit even if the console closes.
function Start-HuddleInternalMonitor {
    $source = @'
const http = require("node:http");
const fs = require("node:fs");
const end = Date.now() + Number(process.argv[2]) * 1000;
function check(port, path) {
  return new Promise(resolve => {
    const start = Date.now();
    const req = http.get({host:"127.0.0.1",port,path,agent:false}, res => {
      res.resume();
      res.on("end", () => finish(res.statusCode + "/" + (Date.now()-start) + "ms"));
      res.on("error", () => finish("interrupted"));
    });
    const timer = setTimeout(() => { finish("timeout"); req.destroy(); }, 2400);
    function finish(value) { clearTimeout(timer); resolve(value); }
    req.on("error", e => finish(e.code || "error"));
  });
}
function metric(file, pattern) {
  try { return Number(fs.readFileSync("/sys/fs/cgroup/"+file,"utf8").match(pattern)[1]); }
  catch { return NaN; }
}
let last;
async function sample() {
  const start = Date.now();
  const [pb, node] = await Promise.all([check(8090,"/api/health"), check(8092,"/key")]);
  const now = Date.now();
  const cpu = metric("cpu.stat",/^usage_usec (\d+)/m);
  const mem = metric("memory.current",/^(\d+)/);
  const oom = metric("memory.events",/^oom_kill (\d+)/m);
  const io = metric("io.pressure",/^some .*total=(\d+)/m);
  const info = [];
  if (last && now > last.now) {
    const elapsed = (now-last.now)*1000;
    if (Number.isFinite(cpu-last.cpu)) info.push("cores="+((cpu-last.cpu)/elapsed).toFixed(2));
    if (Number.isFinite(io-last.io)) info.push("IOwait="+Math.round(100*(io-last.io)/elapsed)+"%");
  }
  if (Number.isFinite(mem)) info.push("cgroup="+Math.round(mem/1048576)+"MB");
  if (Number.isFinite(oom)) info.push("OOMkills="+oom);
  last = {cpu,io,now};
  console.log(start+" PocketBase="+pb+" Node="+node+" "+info.join(" "));
  if (Math.max(now,start+3000)<end) setTimeout(sample, Math.max(0,3000-(now-start)));
}
sample();
'@
    $client = New-Object System.Diagnostics.Process
    $client.StartInfo.FileName = 'docker.exe'
    $client.StartInfo.Arguments = "exec -i huddle-pocketbase node - $Seconds"
    $client.StartInfo.UseShellExecute = $false
    $client.StartInfo.CreateNoWindow = $true
    $client.StartInfo.RedirectStandardInput = $true
    $client.StartInfo.RedirectStandardOutput = $true
    $client.StartInfo.RedirectStandardError = $true
    try {
        [void]$client.Start()
        $errors = $client.StandardError.ReadToEndAsync()
        $client.StandardInput.WriteLine($source)
        $client.StandardInput.Close()
        return @{ Client = $client; Line = $client.StandardOutput.ReadLineAsync(); Errors = $errors }
    } catch {
        $client.Dispose()
        Write-Output 'Docker client unavailable' | Out-Host
        return $null
    }
}

function Read-HuddleInternalMonitor($Monitor) {
    if (!$Monitor -or !$Monitor.Line) { return }
    $received = $false
    while ($Monitor.Line.IsCompleted) {
        $line = $Monitor.Line.Result
        if ($null -eq $line) {
            $Monitor.Line = $null
            if ($Monitor.Client.HasExited -and $Monitor.Client.ExitCode -ne 0) {
                Write-Output 'Container monitor exited with an error. Check Docker and container availability.'
            }
            return
        }
        if ($line -match '^(\d+) (PocketBase=.*)$') {
            $stamp = [DateTimeOffset]::FromUnixTimeMilliseconds([long]$Matches[1]).LocalDateTime
            Write-Output "$($stamp.ToString('HH:mm:ss')) inside $($Matches[2])"
            $received = $true
        }
        $Monitor.Line = $Monitor.Client.StandardOutput.ReadLineAsync()
    }
    if (!$received) { Write-Output 'No new container sample received yet.' }
}

function Get-HuddleSample {
    $cpu = Get-CimInstance Win32_PerfRawData_PerfOS_Processor -Filter "Name='_Total'" -ErrorAction SilentlyContinue
    $tasks = @{}
    $rows = Get-CimInstance Win32_PerfRawData_PerfProc_Process -Property Name,IDProcess,ElapsedTime,PercentProcessorTime,Timestamp_Sys100NS -ErrorAction SilentlyContinue
    foreach ($row in $rows) {
        if ($row.IDProcess -gt 0) { $tasks[$row.IDProcess] = $row }
    }
    return @{ CPU = $cpu; Tasks = $tasks }
}

function Format-HuddleActivity($Before, $After) {
    $a = $Before.CPU
    $b = $After.CPU
    $elapsed = [double]$b.Timestamp_Sys100NS - [double]$a.Timestamp_Sys100NS
    $summary = 'CPU=-'
    if ($a -and $b -and $elapsed -gt 0) {
        $busy = 100 - 100.0 * ($b.PercentProcessorTime - $a.PercentProcessorTime) / $elapsed
        $kernel = 100.0 * ($b.PercentPrivilegedTime - $a.PercentPrivilegedTime) / $elapsed
        $irq = 100.0 * ($b.PercentInterruptTime - $a.PercentInterruptTime) / $elapsed
        $dpc = 100.0 * ($b.PercentDPCTime - $a.PercentDPCTime) / $elapsed
        $summary = 'CPU={0:F1}% kernel={1:F1}% IRQ={2:F1}% DPC={3:F1}%' -f $busy,$kernel,$irq,$dpc
    }
    $usage = foreach ($task in $After.Tasks.Values) {
        $old = $Before.Tasks[$task.IDProcess]
        if (!$old -or $old.ElapsedTime -ne $task.ElapsedTime) { continue }
        $interval = [double]$task.Timestamp_Sys100NS - [double]$old.Timestamp_Sys100NS
        if ($interval -le 0 -or $task.PercentProcessorTime -le $old.PercentProcessorTime) { continue }
        $share = 100.0 * ($task.PercentProcessorTime - $old.PercentProcessorTime) / $interval / [Environment]::ProcessorCount
        [pscustomobject]@{ Name = $task.Name; Id = $task.IDProcess; Share = $share }
    }
    $top = $usage | Sort-Object Share -Descending | Select-Object -First 5 | ForEach-Object {
        '{0}[{1}]={2:F1}%' -f $_.Name,$_.Id,$_.Share
    }
    if (!$top) { $top = '-' }
    return "$summary top=$($top -join ' ')"
}
function Read-HuddleHealth {
    $result = curl.exe --noproxy '*' -s -m 3 -o NUL -w '%{http_code}/%{time_total}s/%{time_connect}' http://127.0.0.1:8090/api/health
    $code = $LASTEXITCODE
    $parts = "$result".Split('/')
    if ($code -eq 0) { return "$($parts[0])/$($parts[1])" }
    if ($code -eq 7) { return 'connection-failed' }
    if ($code -eq 28) {
        if ($parts[2] -match '[1-9]') { return 'connected-no-response' }
        return 'connect-timeout'
    }
    return "curl-error-$code"
}

$until = (Get-Date).AddSeconds($Seconds)
$healthy = 0
$failed = 0
$previous = Get-HuddleSample
$monitor = Start-HuddleInternalMonitor
try {
do {
    $started = Get-Date
    $api = Read-HuddleHealth
    # Include the complete health request, even when it stalls for three seconds.
    $remaining = 3000 - ((Get-Date) - $started).TotalMilliseconds
    if ($remaining -gt 0) { Start-Sleep -Milliseconds ([int]$remaining) }
    $current = Get-HuddleSample
    $activity = Format-HuddleActivity $previous $current
    $previous = $current
    $memory = Get-CimInstance Win32_PerfFormattedData_PerfOS_Memory -ErrorAction SilentlyContinue
    $stats = if ($memory) { "free=$($memory.AvailableMBytes)MB commit=$($memory.PercentCommittedBytesInUse)%" } else { '' }
    Write-Output "$($started.ToString('HH:mm:ss')) Windows API=$api $stats $activity"
    Read-HuddleInternalMonitor $monitor
    if ($api -like '200/*') {
        $healthy++
        $failed = 0
        if ($healthy -eq 3) { Write-Output 'Three successful health checks. Baseline recorded.' }
    } else {
        $healthy = 0
        $failed++
        if ($failed -eq 2) {
            Write-Output 'Health checks failed twice. Avoid new uploads. Waiting for final container samples.'
            Start-Sleep -Seconds 5
            Read-HuddleInternalMonitor $monitor
            break
        }
    }

} while ((Get-Date) -lt $until)
} finally {
    if ($monitor) {
        # Only close this local docker exec client. Never stop the container.
        if (!$monitor.Client.HasExited) { try { $monitor.Client.Kill() } catch {} }
        $monitor.Client.Dispose()
    }
}

# Only print failure categories, never raw daemon logs or other containers' details.
if (Test-Path -LiteralPath $log) {
    $recent = Get-Content -LiteralPath $log -Tail 1000 -ErrorAction SilentlyContinue
    foreach ($pattern in @('out of memory|oom-kill|killed process','no space left','I/O error','kernel panic|soft lockup')) {
        if ($recent -match $pattern) { Write-Output "Recent Docker log match (may predate test): $pattern" }
    }
}
