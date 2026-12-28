#Requires -RunAsAdministrator
$ErrorActionPreference = 'Stop'
$root = Join-Path $env:ProgramData 'Huddle'
$hooks = Join-Path $root 'app\pb_hooks'
$migrations = Join-Path $root 'app\pb_migrations'
$files = @('huddle.js','canvas.js','1798800000_reaction_recent.js','1798900000_giphy_media.js','1799000000_canvas.js')
if (!(Test-Path -LiteralPath (Join-Path $migrations '1798700000_giphy.js'))) { throw 'Install the GIPHY backend first.' }
if ((Get-Service HuddlePocketBase).Status -ne 'Running') { throw 'Start HuddlePocketBase before installing.' }
$backup = Join-Path $root ('before-canvas-' + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $backup | Out-Null
$targets = @{}
foreach ($file in $files) {
    $folder = if ($file -match '^\d') { $migrations } else { $hooks }
    $targets[$file] = Join-Path $folder $file
    if (!(Test-Path -LiteralPath (Join-Path $PSScriptRoot $file) -PathType Leaf)) { throw "Missing $file" }
    if (Test-Path -LiteralPath $targets[$file]) { Copy-Item -LiteralPath $targets[$file] -Destination $backup }
}
Write-Host "Saved previous files in $backup"
Stop-Service HuddlePocketBase
try {
    foreach ($file in $files) {
        Copy-Item -LiteralPath (Join-Path $PSScriptRoot $file) -Destination $targets[$file] -Force
    }
    Start-Service HuddlePocketBase
    for ($attempt=0; $attempt -lt 20; $attempt++) {
        try {
            $health = Invoke-RestMethod 'http://127.0.0.1:8090/api/health' -UseBasicParsing -TimeoutSec 2
            if ($health.code -eq 200) { Write-Host 'Canvas installed. PocketBase is healthy.'; return }
        } catch {}
        Start-Sleep -Seconds 1
    }
    throw 'PocketBase health check failed.'
} catch {
    $failure = $_
    Stop-Service HuddlePocketBase -ErrorAction SilentlyContinue
    foreach ($file in $files) {
        $previous = Join-Path $backup $file
        if (Test-Path -LiteralPath $previous) { Copy-Item -LiteralPath $previous -Destination $targets[$file] -Force }
        elseif (Test-Path -LiteralPath $targets[$file]) { Remove-Item -LiteralPath $targets[$file] }
    }
    Start-Service HuddlePocketBase
    throw $failure
}
