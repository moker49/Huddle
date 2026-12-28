#Requires -RunAsAdministrator
$ErrorActionPreference = 'Stop'
$root = Join-Path $env:ProgramData 'Huddle'
$hook = Join-Path $root 'app\pb_hooks\huddle.js'
$migration = Join-Path $root 'app\pb_migrations\1798800000_reaction_recent.js'
if ((Get-Service HuddlePocketBase).Status -ne 'Running') { throw 'HuddlePocketBase must be running.' }
$backup = Join-Path $root 'huddle-before-reaction-update.js.bak'
Copy-Item -LiteralPath $hook -Destination $backup -Force
Stop-Service HuddlePocketBase
try {
    Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'huddle.js') -Destination $hook -Force
    Copy-Item -LiteralPath (Join-Path $PSScriptRoot '1798800000_reaction_recent.js') -Destination $migration -Force
    Start-Service HuddlePocketBase
    $healthy = $false
    for ($i = 0; $i -lt 20; $i++) {
        try {
            if ((Invoke-RestMethod 'http://127.0.0.1:8090/api/health' -UseBasicParsing -TimeoutSec 2).code -eq 200) { $healthy = $true; break }
        } catch {}
        Start-Sleep -Seconds 1
    }
    if (!$healthy) { throw 'PocketBase did not become healthy.' }
    Write-Host 'Reaction update installed.'
} catch {
    Stop-Service HuddlePocketBase -ErrorAction SilentlyContinue
    Copy-Item -LiteralPath $backup -Destination $hook -Force
    Start-Service HuddlePocketBase
    throw
}
