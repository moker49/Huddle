[CmdletBinding()]
param([string]$Destination = '\\server\Server\docker\chat')
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$stage = Join-Path $Destination 'canvas-update'
if (!(Test-Path -LiteralPath $Destination -PathType Container)) { throw 'Backend deployment share unavailable.' }
New-Item -ItemType Directory -Path $stage -Force | Out-Null
foreach ($relative in @(
    'backend\pb_hooks\canvas.js',
    'backend\pb_hooks\huddle.js',
    'backend\pb_migrations\1798800000_reaction_recent.js',
    'backend\pb_migrations\1798900000_giphy_media.js',
    'backend\pb_migrations\1799000000_canvas.js',
    'tools\native\canvas-update.ps1',
    'tools\native\canvas-update.bat'
)) {
    $source = Join-Path $root $relative
    $folder = if ($relative.EndsWith('.bat')) { $Destination } else { $stage }
    $target = Join-Path $folder (Split-Path -Leaf $relative)
    Copy-Item -LiteralPath $source -Destination $target -Force
    if ((Get-FileHash -LiteralPath $source).Hash -ne (Get-FileHash -LiteralPath $target).Hash) { throw "Copy failed for $relative" }
}
Write-Host 'Canvas staged. Run canvas-update.bat locally on the server.'
