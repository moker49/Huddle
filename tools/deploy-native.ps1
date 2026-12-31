[CmdletBinding()]
param([string]$Destination = '\\server\Server\docker\chat')
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$build = Join-Path $root 'output\native'
$stage = Join-Path $build ([guid]::NewGuid().ToString('N'))
$native = Join-Path $PSScriptRoot 'native'
$push = Join-Path $stage 'push'
if (!(Test-Path -LiteralPath $Destination -PathType Container)) { throw "Missing destination $Destination" }
New-Item -ItemType Directory -Path $push -Force | Out-Null
function Get-CheckedFile($File, $Url, $Hash) {
    if (!(Test-Path -LiteralPath $File)) {
        Invoke-WebRequest -UseBasicParsing -Uri $Url -OutFile $File
    }
    if ((Get-FileHash -LiteralPath $File).Hash -ne $Hash) { throw "Checksum mismatch for $File" }
}
try {
    $node = (Get-Command node.exe).Source
    if ((Get-AuthenticodeSignature $node).Status -ne 'Valid') { throw 'Install a signed x64 Node runtime.' }
    & $node -e "if(process.arch!=='x64'||!require('node:sqlite').DatabaseSync)process.exit(1)"
    if ($LASTEXITCODE) { throw 'Use x64 Node 22.13+ with node:sqlite.' }
    Copy-Item -LiteralPath $node -Destination $stage
    Copy-Item -LiteralPath (Join-Path (Split-Path $node) 'LICENSE') -Destination (Join-Path $stage 'Node-LICENSE.txt')
    $wrapper = Join-Path $build 'WinSW.NET4.exe'
    Get-CheckedFile $wrapper 'https://github.com/winsw/winsw/releases/download/v2.12.0/WinSW.NET4.exe' '923111C7142B3DC783A3C722B19B8A21BCB78222D7A136AC33F0CA8A29F4CB66'
    # WinSW status doesn't read the installation-only fields. Validate both
    # configurations with the actual wrapper before publishing the archive.
    [void][Reflection.Assembly]::LoadFrom($wrapper)
    foreach ($service in 'HuddlePocketBase','HuddlePush') {
        $xml = Get-Content -Raw -LiteralPath (Join-Path $native "$service.xml")
        $config = [WinSW.XmlServiceConfig]::FromXML($xml)
        if ($config.Name -ne $service -or !$config.DisplayName -or !$config.Description -or
            !$config.Executable -or !$config.Arguments -or $config.StartMode -ne 'Manual' -or
            $config.ServiceAccount.FullUser -ne 'NT AUTHORITY\LocalService' -or
            !$config.FailureActions.Count -or !$config.Log.Mode) { throw "Invalid service configuration for $service" }
        Copy-Item -LiteralPath $wrapper -Destination (Join-Path $stage "$service.exe")
        Copy-Item -LiteralPath (Join-Path $native "$service.xml") -Destination $stage
    }
    $archive = Join-Path $root 'backend\pocketbase_0.40.6_windows_amd64.zip'
    Get-CheckedFile $archive 'https://github.com/pocketbase/pocketbase/releases/download/v0.40.6/pocketbase_0.40.6_windows_amd64.zip' '33a2a1d255cadded77346fc7f5de37dca21ba4bad0d9cae0235a50b3b703d6d9'
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    [IO.Compression.ZipFile]::ExtractToDirectory($archive, $stage)
    Copy-Item -LiteralPath (Join-Path $native 'verify.cjs') -Destination $stage
    foreach ($folder in 'pb_hooks','pb_migrations') {
        Copy-Item -LiteralPath (Join-Path $root "backend\$folder") -Destination $stage -Recurse
    }
    foreach ($file in 'package.json','package-lock.json','server.cjs','linkPreview.cjs') {
        Copy-Item -LiteralPath (Join-Path $root "backend\push\$file") -Destination $push
    }
    & npm.cmd ci --prefix $push --omit=dev --ignore-scripts --no-audit --no-fund --prefer-offline
    if ($LASTEXITCODE) { throw 'Could not package push dependencies.' }
    $zip = Join-Path $build 'native-runtime.zip'
    if (Test-Path -LiteralPath $zip) { Remove-Item -LiteralPath $zip }
    [IO.Compression.ZipFile]::CreateFromDirectory($stage,$zip,[IO.Compression.CompressionLevel]::Fastest,$false)
    $hash = (Get-FileHash -LiteralPath $zip).Hash
    $target = Join-Path $Destination 'native-runtime.zip'
    Copy-Item -LiteralPath $zip -Destination $target -Force
    if ((Get-FileHash -LiteralPath $target).Hash -ne $hash) { throw 'Runtime copy failed.' }
    $script = Get-Content -Raw -LiteralPath (Join-Path $native 'migrate-native.ps1')
    Set-Content -LiteralPath (Join-Path $Destination 'migrate-native.ps1') -Value ($script.Replace('RUNTIME_SHA256',$hash)) -Encoding UTF8
    Copy-Item -LiteralPath (Join-Path $native 'migrate-native.bat') -Destination $Destination -Force
    Write-Host "Ready at $Destination. Run migrate-native.bat locally on the server."
} finally {
    if ((Split-Path $stage -Parent) -eq $build -and (Split-Path $stage -Leaf) -match '^[a-f0-9]{32}$') {
        Remove-Item -LiteralPath $stage -Recurse -Force
    }
}
