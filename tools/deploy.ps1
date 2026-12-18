[CmdletBinding(SupportsShouldProcess = $true)]
param(
    [string]$Destination = '\\server\Server\chat'
)

$ErrorActionPreference = 'Stop'
$projectRoot = Split-Path -Parent $PSScriptRoot
$dist = Join-Path $projectRoot 'dist'

if (-not (Test-Path -LiteralPath $Destination -PathType Container)) {
    throw "Deployment directory does not exist or is inaccessible: $Destination"
}
if (-not (Test-Path -LiteralPath (Join-Path $Destination 'web.config') -PathType Leaf)) {
    throw "The destination must already contain its IIS web.config: $Destination"
}

Push-Location $projectRoot
try {
    if ($PSCmdlet.ShouldProcess($Destination, 'Build and deploy frontend files, preserving web.config')) {
        & npm.cmd run build
        if ($LASTEXITCODE -ne 0) { throw "Build failed with exit code $LASTEXITCODE." }
        if (-not (Test-Path -LiteralPath (Join-Path $dist 'index.html') -PathType Leaf)) {
            throw 'Build did not produce dist/index.html.'
        }

        # Keep the server's configuration and existing files; do not mirror or delete.
        & robocopy.exe $dist $Destination /E /XF web.config /R:2 /W:2
        $copyExitCode = $LASTEXITCODE
        if ($copyExitCode -ge 8) { throw "Deployment copy failed with robocopy exit code $copyExitCode." }
        Write-Host "Frontend deployed to $Destination (robocopy exit code $copyExitCode)."
    }
} finally {
    Pop-Location
}
