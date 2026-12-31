#Requires -RunAsAdministrator
$ErrorActionPreference = 'Stop'
$root = Join-Path $env:ProgramData 'Huddle'
$app = Join-Path $root 'app'
$service = Get-CimInstance Win32_Service -Filter "Name='HuddlePocketBase'"
if (!$service -or $service.State -ne 'Running' -or $service.PathName.Trim('"') -ne "$app\HuddlePocketBase.exe") {
    throw "Expected a running native HuddlePocketBase service in $app."
}

function Wait-HuddleHealth {
    for ($attempt = 0; $attempt -lt 20; $attempt++) {
        try {
            if ((Invoke-RestMethod 'http://127.0.0.1:8090/api/health' -UseBasicParsing -TimeoutSec 2).code -eq 200) { return }
        } catch {}
        Start-Sleep -Seconds 1
    }
    throw 'PocketBase health check failed.'
}

$manifest = Get-Content -Raw -LiteralPath "$PSScriptRoot\files.json" | ConvertFrom-Json
if ('pb_hooks\main.pb.js' -notin $manifest.Path -or 'pb_migrations\1797400000_huddle.js' -notin $manifest.Path) {
    throw 'Incomplete deployment manifest.'
}
$changes = @(foreach ($file in $manifest) {
    if ($file.Path -notmatch '^((pb_hooks|pb_migrations)\\[\w.-]+\.js|push\\((server|linkPreview)\.cjs|package(-lock)?\.json))$') { throw 'Invalid deployment path.' }
    $source = Join-Path $PSScriptRoot $file.Path
    if ((Get-FileHash -LiteralPath $source).Hash -ne $file.Hash) { throw "Incomplete copy of $source" }
    $target = Join-Path $app $file.Path
    if ((Test-Path -LiteralPath $target -PathType Leaf) -and (Get-FileHash -LiteralPath $target).Hash -eq $file.Hash) { continue }
    $file
})
if (!$changes.Count) { Write-Host 'PocketBase is already up to date.'; return }

$backup = Join-Path $root ('before-update-' + [guid]::NewGuid().ToString('N'))
foreach ($folder in 'pb_hooks','pb_migrations','push') {
    New-Item -ItemType Directory -Path "$backup\$folder" -Force | Out-Null
}
foreach ($file in $changes) {
    $target = Join-Path $app $file.Path
    if (Test-Path -LiteralPath $target -PathType Leaf) {
        Copy-Item -LiteralPath $target -Destination (Join-Path $backup $file.Path)
    }
}
Write-Host "Saved previous files in $backup"
$pushChanged = @($changes | Where-Object { $_.Path.StartsWith('push\') }).Count -gt 0
$dependencies = $changes | Where-Object { $_.Path -eq 'push\package-lock.json' }
if ($dependencies) {
    $archive = "$PSScriptRoot\push\node_modules.zip"
    if ((Get-FileHash -LiteralPath $archive).Hash -ne $dependencies.RuntimeHash) { throw 'Incomplete push dependencies.' }
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    $staged = "$backup\push\staged\node_modules"
    [IO.Compression.ZipFile]::ExtractToDirectory($archive,$staged)
    & "$app\node.exe" -e "require(process.argv[1])" "$staged\sharp"
    if ($LASTEXITCODE) { throw 'Unable to load the preview image processor.' }
}
Stop-Service HuddlePocketBase
try {
    if ($pushChanged) { Stop-Service HuddlePush }
    if ($dependencies) {
        Move-Item -LiteralPath "$app\push\node_modules" -Destination "$backup\push\node_modules"
        Move-Item -LiteralPath $staged -Destination "$app\push\node_modules"
    }
    foreach ($file in $changes) {
        $target = Join-Path $app $file.Path
        Copy-Item -LiteralPath (Join-Path $PSScriptRoot $file.Path) -Destination $target -Force
        if ((Get-FileHash -LiteralPath $target).Hash -ne $file.Hash) { throw "Copy failed for $target" }
    }
    if ($pushChanged) {
        Start-Service HuddlePush
        Start-Sleep -Seconds 2
        Invoke-RestMethod 'http://127.0.0.1:8092/key' -TimeoutSec 5 | Out-Null
    }
    Start-Service HuddlePocketBase
    Wait-HuddleHealth
    Write-Host "Updated $($changes.Count) files. PocketBase is healthy."
} catch {
    $failure = $_
    Write-Warning 'Restoring previous files. Database migrations cannot be automatically reversed.'
    Stop-Service HuddlePocketBase
    if ($pushChanged) { Stop-Service HuddlePush }
    if ($dependencies -and (Test-Path -LiteralPath "$backup\push\node_modules")) {
        if (Test-Path -LiteralPath "$app\push\node_modules") {
            Move-Item -LiteralPath "$app\push\node_modules" -Destination "$backup\push\failed-dependencies"
        }
        Move-Item -LiteralPath "$backup\push\node_modules" -Destination "$app\push\node_modules"
    }
    foreach ($file in $changes) {
        $previous = Join-Path $backup $file.Path
        $target = Join-Path $app $file.Path
        if (Test-Path -LiteralPath $previous -PathType Leaf) {
            Copy-Item -LiteralPath $previous -Destination $target -Force
        } elseif (Test-Path -LiteralPath $target -PathType Leaf) {
            Move-Item -LiteralPath $target -Destination ($previous + '.failed')
        }
    }
    if ($pushChanged) {
        Start-Service HuddlePush
        Start-Sleep -Seconds 2
        Invoke-RestMethod 'http://127.0.0.1:8092/key' -TimeoutSec 5 | Out-Null
    }
    Start-Service HuddlePocketBase
    Wait-HuddleHealth
    throw $failure
}
