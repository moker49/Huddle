[CmdletBinding()]
param([string]$OutputPath = (Join-Path (Split-Path -Parent $PSScriptRoot) 'output/huddle-backend.zip'))
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$stage = Join-Path ([IO.Path]::GetTempPath()) ("huddle-package-" + [guid]::NewGuid())
try {
    New-Item -ItemType Directory -Path $stage | Out-Null
    Copy-Item (Join-Path $root 'backend/Dockerfile') $stage
    Copy-Item (Join-Path $root 'backend/pb_hooks') $stage -Recurse
    Copy-Item (Join-Path $root 'backend/pb_migrations') $stage -Recurse
    New-Item -ItemType Directory -Path (Join-Path $stage 'push') | Out-Null
    Copy-Item "$root/backend/push/*.cjs","$root/backend/push/package*.json" (Join-Path $stage 'push')
    Copy-Item (Join-Path $PSScriptRoot 'run-backend-container.ps1') $stage
    $output = [IO.Path]::GetFullPath($OutputPath)
    New-Item -ItemType Directory -Force -Path (Split-Path -Parent $output) | Out-Null
    Compress-Archive -Path (Join-Path $stage '*') -DestinationPath $output -Force
    Write-Host "Backend package created: $output"
} finally {
    if (Test-Path -LiteralPath $stage) { Remove-Item -LiteralPath $stage -Recurse -Force }
}
