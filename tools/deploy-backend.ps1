[CmdletBinding(SupportsShouldProcess = $true)]
param(
    [string]$Destination = '\\server\Server\docker\chat',
    [string]$WebDestination = '\\server\Server\chat'
)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
if (-not (Test-Path -LiteralPath $Destination -PathType Container)) {
    throw "Deployment directory does not exist or is inaccessible: $Destination"
}
$target = Join-Path $Destination 'backend'
foreach ($folder in @('pb_hooks', 'pb_migrations')) {
    $source = Join-Path $root "backend/$folder"
    $destinationFolder = Join-Path $target $folder
    if (Test-Path -LiteralPath $destinationFolder -PathType Container) {
        $destinationBase = (Resolve-Path -LiteralPath $destinationFolder).ProviderPath.TrimEnd('\') + '\'
        foreach ($file in Get-ChildItem -LiteralPath $destinationFolder -File -Recurse) {
            $relative = $file.FullName.Substring($destinationBase.Length)
            if (-not (Test-Path -LiteralPath (Join-Path $source $relative) -PathType Leaf)) {
                throw "Unexpected file in deployed $folder`: $($file.FullName). Review it before deploying."
            }
        }
    }
}
if ($PSCmdlet.ShouldProcess($Destination, 'Update backend files and the server launcher')) {
    New-Item -ItemType Directory -Force -Path $target | Out-Null
    Copy-Item -LiteralPath (Join-Path $root 'backend/Dockerfile') -Destination $target -Force
    foreach ($folder in @('pb_hooks', 'pb_migrations')) {
        $destinationFolder = Join-Path $target $folder
        New-Item -ItemType Directory -Force -Path $destinationFolder | Out-Null
        & robocopy.exe (Join-Path $root "backend/$folder") $destinationFolder /E /R:2 /W:2
        if ($LASTEXITCODE -ge 8) { throw "Failed to copy $folder (robocopy exit code $LASTEXITCODE)." }
    }
    New-Item -ItemType Directory -Force -Path (Join-Path $target 'push') | Out-Null
    Copy-Item -LiteralPath (Join-Path $root 'backend/push/package.json'), (Join-Path $root 'backend/push/package-lock.json'), (Join-Path $root 'backend/push/server.cjs'), (Join-Path $root 'backend/push/linkPreview.cjs') -Destination (Join-Path $target 'push') -Force
    Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'run-backend-container.ps1') -Destination $target -Force
    Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'run_container.bat') -Destination $Destination -Force
    Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'diagnose-upload.bat'), (Join-Path $PSScriptRoot 'diagnose-upload.ps1') -Destination $Destination -Force
    & (Join-Path $PSScriptRoot 'deploy.ps1') -WebOnly -Destination $WebDestination
    Write-Host "Backend files deployed to $target. Run run_container.bat on the server."
}
