#Requires -RunAsAdministrator
$ErrorActionPreference = 'Stop'
$root = Join-Path $env:ProgramData 'Huddle'
$hook = Join-Path $root 'app\pb_hooks\huddle.js'
$migration = Join-Path $root 'app\pb_migrations\1798700000_giphy.js'
Add-Type -Path "$env:windir\System32\inetsrv\Microsoft.Web.Administration.dll"
$iis = New-Object Microsoft.Web.Administration.ServerManager
try {
    $paths = @(foreach ($site in $iis.Sites) {
        if ($site.Bindings | Where-Object { $_.Host -eq 'chat.efren.org' }) {
            $site.Applications['/'].VirtualDirectories['/'].PhysicalPath
        }
    }) | Sort-Object -Unique
    if (@($paths).Count -gt 1) { throw 'Multiple IIS roots found.' }
    $webRoot = if ($paths) { [Environment]::ExpandEnvironmentVariables([string]$paths) } else { Join-Path (Get-SmbShare -Name 'Server').Path 'chat' }
} finally { $iis.Dispose() }
if ($webRoot -notmatch '^[A-Za-z]:\\') { throw 'The IIS directory must be local.' }
$index = Join-Path $webRoot 'index.html'
$oldHook = 'OLD_HOOK_HASH'
$newHook = 'NEW_HOOK_HASH'
$oldIndex = 'OLD_INDEX_HASH'
$newIndex = 'NEW_INDEX_HASH'
if ((Get-FileHash "$PSScriptRoot\huddle.js").Hash -ne $newHook -or (Get-FileHash "$PSScriptRoot\index.html").Hash -ne $newIndex -or (Get-FileHash "$PSScriptRoot\1798700000_giphy.js").Hash -ne 'MIGRATION_HASH') { throw 'Incomplete staged update.' }
$current = (Get-FileHash $hook).Hash
$web = (Get-FileHash $index).Hash
if ($current -notin $oldHook,$newHook -or $web -notin $oldIndex,$newIndex) { throw 'Unexpected installed version. No changes made.' }
if ((Get-Service HuddlePocketBase).Status -ne 'Running') { throw 'HuddlePocketBase must be running.' }
function Wait-Healthy {
    for ($i=0; $i -lt 20; $i++) {
        try { if ((Invoke-RestMethod 'http://127.0.0.1:8090/api/health' -UseBasicParsing -TimeoutSec 2).code -eq 200) { return } } catch {}
        Start-Sleep -Seconds 1
    }
    throw 'PocketBase did not become healthy.'
}
if ($current -eq $oldHook) {
    $backup = Join-Path $root 'huddle-before-giphy.js.bak'
    Copy-Item $hook $backup -Force
    Stop-Service HuddlePocketBase
    try {
        Copy-Item "$PSScriptRoot\1798700000_giphy.js" $migration -Force
        Copy-Item "$PSScriptRoot\huddle.js" $hook -Force
        Start-Service HuddlePocketBase
        Wait-Healthy
    } catch {
        $failure = $_
        Stop-Service HuddlePocketBase -ErrorAction SilentlyContinue
        Copy-Item $backup $hook -Force
        Start-Service HuddlePocketBase
        Wait-Healthy
        throw $failure
    }
} else { Wait-Healthy }
if ($web -eq $oldIndex) { Copy-Item "$PSScriptRoot\index.html" $index -Force }
if ((Get-FileHash $index).Hash -ne $newIndex) { throw 'Frontend update failed. Run the updater again.' }
Write-Host 'GIPHY update installed.' -ForegroundColor Green
