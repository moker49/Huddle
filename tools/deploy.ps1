[CmdletBinding(SupportsShouldProcess = $true)]
param(
    [string]$Destination = '\\server\Server\chat',
    [string]$BackendDestination = '\\server\Server\docker\chat',
    [switch]$WebOnly,
    [switch]$BackendOnly
)

$ErrorActionPreference = 'Stop'
$projectRoot = Split-Path -Parent $PSScriptRoot
$dist = Join-Path $projectRoot 'dist'

if ($WebOnly -and $BackendOnly) { throw 'Choose either -WebOnly or -BackendOnly.' }
$targets = @()
if (!$BackendOnly) { $targets += "IIS at $Destination" }
if (!$WebOnly) { $targets += "native PocketBase staging at $BackendDestination" }
if (!$PSCmdlet.ShouldProcess(($targets -join ' and '), 'Deploy Huddle')) { return }

if (!$WebOnly -and !(Test-Path -LiteralPath $BackendDestination -PathType Container)) {
    throw "Backend staging directory does not exist or is inaccessible: $BackendDestination"
}
if (!$BackendOnly -and !(Test-Path -LiteralPath (Join-Path $Destination 'web.config') -PathType Leaf)) {
    throw "The destination must already contain its IIS web.config: $Destination"
}

Push-Location -LiteralPath $projectRoot
try {
    if (!$BackendOnly) {
        & npm.cmd run build
        if ($LASTEXITCODE -ne 0) { throw "Build failed with exit code $LASTEXITCODE." }
        if (-not (Test-Path -LiteralPath (Join-Path $dist 'index.html') -PathType Leaf)) {
            throw 'Build did not produce dist/index.html.'
        }
    }

    if (!$WebOnly) {
        $stage = Join-Path $BackendDestination 'huddle-update'
        $manifest = foreach ($folder in 'pb_hooks','pb_migrations','push') {
            $source = Join-Path $projectRoot "backend\$folder"
            $target = Join-Path $stage $folder
            New-Item -ItemType Directory -Path $target -Force | Out-Null
            $files = @(Get-ChildItem -LiteralPath $source -File -Filter '*.js')
            if ($folder -eq 'push') {
                $files = Get-ChildItem -LiteralPath $source -File | Where-Object { $_.Name -match '(\.cjs$|^package(-lock)?\.json$)' }
                # Build the Windows dependencies once per lockfile, without requiring npm on the server.
                $lock = (Get-FileHash -LiteralPath "$source\package-lock.json").Hash
                $build = Join-Path $projectRoot "output\native\push-$lock"
                $archive = "$build.zip"
                if (!(Test-Path -LiteralPath $archive)) {
                    New-Item -ItemType Directory -Path $build -Force | Out-Null
                    Copy-Item -LiteralPath "$source\package.json","$source\package-lock.json" -Destination $build -Force
                    & npm.cmd ci --prefix $build --omit=dev --ignore-scripts --no-audit --no-fund --prefer-offline | Out-Host
                    if ($LASTEXITCODE) { throw 'Could not package preview dependencies.' }
                    & node.exe -e "if(process.arch!=='x64'||process.platform!=='win32')process.exit(1); require(process.argv[1])" "$build\node_modules\sharp"
                    if ($LASTEXITCODE) { throw 'The preview service needs Windows x64 image processing binaries.' }
                    Add-Type -AssemblyName System.IO.Compression.FileSystem
                    [IO.Compression.ZipFile]::CreateFromDirectory("$build\node_modules",$archive,[IO.Compression.CompressionLevel]::Fastest,$false)
                }
                $runtimeHash = (Get-FileHash -LiteralPath $archive).Hash
                $runtime = "$target\node_modules.zip"
                if (!(Test-Path -LiteralPath $runtime) -or (Get-FileHash -LiteralPath $runtime).Hash -ne $runtimeHash) {
                    Copy-Item -LiteralPath $archive -Destination $runtime -Force
                }
            }
            if (!$files.Count) { throw "No files found in $source" }
            foreach ($file in $files) {
                $hash = (Get-FileHash -LiteralPath $file.FullName).Hash
                $copy = Join-Path $target $file.Name
                Copy-Item -LiteralPath $file.FullName -Destination $copy -Force
                if ((Get-FileHash -LiteralPath $copy).Hash -ne $hash) { throw "Copy failed for $copy" }
                $entry = [pscustomobject]@{ Path = "$folder\$($file.Name)"; Hash = $hash }
                if ($file.Name -eq 'package-lock.json') { $entry | Add-Member -NotePropertyName RuntimeHash -NotePropertyValue $runtimeHash }
                $entry
            }
        }
        Copy-Item -LiteralPath "$PSScriptRoot\native\update-huddle.ps1" -Destination $stage -Force
        $manifest | ConvertTo-Json | Set-Content -LiteralPath "$stage\files.json" -Encoding UTF8
        Copy-Item -LiteralPath "$PSScriptRoot\native\update-huddle.bat" -Destination $BackendDestination -Force
    }

    if (!$BackendOnly) {
        # Publish the entry point last so new asset URLs are already available.
        & robocopy.exe $dist $Destination /E /XF web.config index.html /R:2 /W:2
        $copyExitCode = $LASTEXITCODE
        if ($copyExitCode -ge 8) { throw "Deployment copy failed with robocopy exit code $copyExitCode." }
        Copy-Item -LiteralPath "$dist\index.html" -Destination $Destination -Force
        Write-Host "Frontend deployed to $Destination."
    }
    if (!$WebOnly) {
        Write-Host "Backend staged at $BackendDestination. Run update-huddle.bat locally on the server."
    }
} finally {
    Pop-Location
}
