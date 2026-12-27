#Requires -RunAsAdministrator
$ErrorActionPreference = 'Stop'
$root = Join-Path $env:ProgramData 'Huddle'
$app = Join-Path $root 'app'
$data = Join-Path $root 'pb_data'
$logs = Join-Path $root 'logs'
$container = 'huddle-pocketbase'
$services = @('HuddlePush', 'HuddlePocketBase')
$archive = Join-Path $PSScriptRoot 'native-runtime.zip'
function Invoke-HuddleDocker {
    & docker.exe @args
    if ($LASTEXITCODE) { throw "Docker $($args[0]) failed ($LASTEXITCODE). Check Docker Desktop." }
}
function Set-HuddleAccess($Folder, $Access) {
    & icacls.exe $Folder /inheritance:r /grant:r '*S-1-5-18:(OI)(CI)F' '*S-1-5-32-544:(OI)(CI)F' "*S-1-5-19:(OI)(CI)$Access" | Out-Null
    if ($LASTEXITCODE) { throw "Could not protect $Folder" }
}
function Wait-HuddleEndpoint($Url, $Field, $Expected) {
    for ($i=0; $i -lt 20; $i++) {
        try {
            $response = Invoke-RestMethod -Uri $Url -UseBasicParsing -TimeoutSec 2
            if ($response.$Field -ceq $Expected) { return }
        } catch {}
        Start-Sleep -Seconds 1
    }
    throw "Startup check failed at $Url"
}
function Assert-HuddlePortFree([int]$Port) {
    for ($i=0; $i -lt 10; $i++) {
        $ports = [Net.NetworkInformation.IPGlobalProperties]::GetIPGlobalProperties().GetActiveTcpListeners()
        if (!($ports | Where-Object { $_.Port -eq $Port -and $_.Address.ToString() -in @('0.0.0.0','127.0.0.1','::') })) { return }
        Start-Sleep -Seconds 1
    }
    throw "Port $Port is still in use."
}
function Test-HuddleRegistration([string]$Name) {
    $entry = Get-CimInstance Win32_Service -Filter "Name='$Name'"
    return ($null -ne $entry -and $entry.State -eq 'Stopped' -and
        $entry.PathName.Trim('"') -eq "$app\$Name.exe")
}
function Repair-IncompleteHuddleSetup {
    if (!(Test-Path -LiteralPath $root)) { return }
    # The first installer registered HuddlePush before discovering the missing
    # description. Only recover that exact case, before any Docker data copy.
    foreach ($path in $root,$app,$data) {
        if (!(Test-Path -LiteralPath $path -PathType Container) -or
            ((Get-Item -LiteralPath $path -Force).Attributes -band [IO.FileAttributes]::ReparsePoint)) {
            throw "Unexpected installation at $root. No changes made."
        }
    }
    if ((Get-ChildItem -LiteralPath $data -Force | Select-Object -First 1) -or
        (Get-Service HuddlePocketBase -ErrorAction SilentlyContinue)) {
        throw "Existing data or PocketBase service detected. Leaving $root untouched."
    }
    $old = [xml](Get-Content -LiteralPath "$app\HuddlePush.xml" -Raw)
    if ($old.service.id -ne 'HuddlePush' -or $old.service.description -or
        $old.service.executable -ne '%BASE%\node.exe' -or
        (Get-FileHash -LiteralPath "$app\HuddlePush.exe").Hash -ne '923111C7142B3DC783A3C722B19B8A21BCB78222D7A136AC33F0CA8A29F4CB66') {
        throw "Unrecognized installation at $root. No changes made."
    }
    if (Get-Service HuddlePush -ErrorAction SilentlyContinue) {
        if (!(Test-HuddleRegistration HuddlePush)) { throw 'Existing HuddlePush is running or uses another path. No changes made.' }
        Write-Host 'Removing incomplete HuddlePush registration...'
        & sc.exe delete HuddlePush
        if ($LASTEXITCODE) { throw 'Could not remove the incomplete registration.' }
        for ($i=0; $i -lt 10 -and (Get-Service HuddlePush -ErrorAction SilentlyContinue); $i++) { Start-Sleep -Seconds 1 }
        if (Get-Service HuddlePush -ErrorAction SilentlyContinue) { throw 'Close Services and retry after Windows finishes removing HuddlePush.' }
    }
    $backup = 'Huddle-incomplete-' + (Get-Date -Format 'yyyyMMddHHmmss')
    Rename-Item -LiteralPath $root -NewName $backup
    Write-Host "Preserved incomplete installation at $env:ProgramData\$backup"
}
Write-Host 'Checking runtime, Docker and ports before stopping anything...'
if ((Get-FileHash -LiteralPath $archive).Hash -ne 'RUNTIME_SHA256') { throw 'Incomplete runtime package. Redeploy native files.' }
$source = (Invoke-HuddleDocker inspect $container | Out-String | ConvertFrom-Json) | Select-Object -First 1
if ($source.Name -ne "/$container" -or !($source.Mounts | Where-Object { $_.Destination -eq '/pb_data' -and $_.Type -eq 'volume' })) {
    throw 'Expected the Huddle container with a /pb_data volume.'
}
if ($source.HostConfig.AutoRemove -or $source.State.Paused -or $source.State.Restarting) { throw 'Unsafe Docker state. No change made.' }
$policy = $source.HostConfig.RestartPolicy.Name
if ($policy -notin 'no','unless-stopped','always') { throw "Unexpected restart policy $policy" }
Assert-HuddlePortFree 8092
Repair-IncompleteHuddleSetup
foreach ($name in $services) {
    if (Get-Service -Name $name -ErrorAction SilentlyContinue) { throw "$name is already installed." }
}
$created = @()
$changed = $false
$restore = [bool]$source.State.Running
New-Item -ItemType Directory -Path $root | Out-Null
try {
    Set-HuddleAccess $root 'RX'
    foreach ($dir in $data,$logs) {
        New-Item -ItemType Directory -Path $dir | Out-Null
        Set-HuddleAccess $dir 'M'
    }
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    [IO.Compression.ZipFile]::ExtractToDirectory($archive, $app)
    & "$app\node.exe" --check "$app\push\server.cjs"
    if ($LASTEXITCODE) { throw 'Node validation failed.' }
    & "$app\pocketbase.exe" --version
    if ($LASTEXITCODE) { throw 'PocketBase validation failed.' }
    foreach ($name in $services) {
        & "$app\$name.exe" install
        if ($LASTEXITCODE) {
            if (Test-HuddleRegistration $name) { $created += $name }
            throw "Could not register $name"
        }
        $created += $name
        Set-Service -Name $name -StartupType Manual
    }

    Write-Host 'Stopping only Huddle and copying the complete Docker data volume. Large copies may take several minutes.'
    Invoke-HuddleDocker update --restart=no $container
    $changed = $true
    if ($restore) { Invoke-HuddleDocker stop -t 45 $container }
    if ((Invoke-HuddleDocker inspect --format '{{.State.Running}}' $container) -ne 'false') { throw 'Container is still running.' }
    Assert-HuddlePortFree 8090
    Invoke-HuddleDocker cp "$($container):/pb_data/." $data
    foreach ($file in 'data.db','push-vapid.json') {
        if (!(Test-Path -LiteralPath (Join-Path $data $file) -PathType Leaf)) { throw "Missing $file in copy" }
    }
    Write-Host 'Checking database, notification keys and uploaded files...'
    & "$app\node.exe" --no-warnings "$app\verify.cjs" $data
    if ($LASTEXITCODE) { throw 'Copied data verification failed.' }
    $key = (Get-Content -LiteralPath "$data\push-vapid.json" -Raw | ConvertFrom-Json).publicKey
    Start-Service HuddlePush
    Wait-HuddleEndpoint 'http://127.0.0.1:8092/key' 'publicKey' $key
    Start-Service HuddlePocketBase
    Wait-HuddleEndpoint 'http://127.0.0.1:8090/api/health' 'code' 200
    foreach ($name in $services) { Set-Service -Name $name -StartupType Automatic }
    Write-Host "Migration complete. Windows services are running. Data: $data. Logs: $logs" -ForegroundColor Green
    Write-Host 'The Huddle container retains the original snapshot. Do not restart it or run run_container.bat.'
} catch {
    $failure = $_
    Write-Warning "Migration failed: $failure"
    foreach ($name in @('HuddlePocketBase','HuddlePush')) {
        if ($created -contains $name) {
            Set-Service -Name $name -StartupType Disabled -ErrorAction Continue
            if ((Get-Service $name).Status -ne 'Stopped') { Stop-Service -Name $name }
            & "$app\$name.exe" uninstall
            if ($LASTEXITCODE) { Write-Warning "Inspect Windows service $name before retrying." }
        }
    }
    if ($changed) {
        Assert-HuddlePortFree 8090
        Invoke-HuddleDocker update "--restart=$policy" $container
        if ($restore) {
            Invoke-HuddleDocker start $container
            Wait-HuddleEndpoint 'http://127.0.0.1:8090/api/health' 'code' 200
            Write-Host 'Original Docker API restored.'
        }
    }
    if (!(Get-Service -Name $services -ErrorAction SilentlyContinue)) {
        $failed = 'Huddle-failed-' + (Get-Date -Format 'yyyyMMddHHmmss')
        Rename-Item -LiteralPath $root -NewName $failed
        Write-Host "Retained failed installation for inspection in $env:ProgramData\$failed"
    }
    throw $failure
}

