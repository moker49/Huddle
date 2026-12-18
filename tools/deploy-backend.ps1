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
$release = 'release-' + [DateTime]::UtcNow.ToString('yyyyMMddHHmmss') + '-' + [guid]::NewGuid().ToString('N').Substring(0, 8)
$target = Join-Path $Destination $release
if ($PSCmdlet.ShouldProcess($Destination, 'Copy a new backend release and update the server launcher')) {
    New-Item -ItemType Directory -Path $target | Out-Null
    Copy-Item -LiteralPath (Join-Path $root 'backend/Dockerfile') -Destination $target
    Copy-Item -LiteralPath (Join-Path $root 'backend/pb_hooks') -Destination $target -Recurse
    Copy-Item -LiteralPath (Join-Path $root 'backend/pb_migrations') -Destination $target -Recurse
    New-Item -ItemType Directory -Path (Join-Path $target 'push') | Out-Null
    Copy-Item -LiteralPath (Join-Path $root 'backend/push/package.json'), (Join-Path $root 'backend/push/package-lock.json'), (Join-Path $root 'backend/push/server.cjs') -Destination (Join-Path $target 'push')
    Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'run-backend-container.ps1') -Destination $target
    Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'run_container.bat') -Destination $Destination -Force
    & (Join-Path $PSScriptRoot 'deploy.ps1') -Destination $WebDestination
    Set-Content -LiteralPath (Join-Path $Destination 'current-release.txt') -Value $release -Encoding Ascii
    Write-Host "Backend files deployed to $target. Run run_container.bat on the server."
}
