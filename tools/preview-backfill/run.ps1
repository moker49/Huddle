param([switch]$Apply)
$ErrorActionPreference = 'Stop'
$root = Join-Path $env:ProgramData 'Huddle'
$app = Join-Path $root 'app'
$data = Join-Path $root 'pb_data'
function Invoke-PreviewBackfill([string]$Mode) {
    & "$app\node.exe" --no-warnings "$PSScriptRoot\backfill.cjs" $app $data $Mode
    if ($LASTEXITCODE) { throw "Preview backfill failed. Check the output above." }
}

$report = Invoke-PreviewBackfill '--count'
Write-Output $report
if (!$Apply -or $report -eq 'Eligible uploads: 0') { return }
$service = Get-CimInstance Win32_Service -Filter "Name='HuddlePocketBase'"
if (!$service -or $service.State -ne 'Running' -or $service.PathName.Trim('"') -ne "$app\HuddlePocketBase.exe") {
    throw "Expected the running native HuddlePocketBase service in $app."
}
try {
    Stop-Service HuddlePocketBase
    Invoke-PreviewBackfill '--apply'
} finally {
    Start-Service HuddlePocketBase
    $healthy = $false
    for ($attempt = 0; $attempt -lt 20; $attempt++) {
        try {
            if ((Invoke-RestMethod 'http://127.0.0.1:8090/api/health' -UseBasicParsing -TimeoutSec 2).code -eq 200) {
                $healthy = $true
                break
            }
        } catch {}
        Start-Sleep -Seconds 1
    }
    if (!$healthy) { throw 'PocketBase restarted but failed its health check. Check the service logs.' }
}
