$ErrorActionPreference = 'Stop'
$version = '0.40.6'
$name = "pocketbase_${version}_windows_amd64.zip"
$zip = Join-Path $PSScriptRoot $name
$target = Join-Path $PSScriptRoot 'pocketbase.exe'
if (Test-Path -LiteralPath $target) { throw 'PocketBase is already installed.' }
Invoke-WebRequest "https://github.com/pocketbase/pocketbase/releases/download/v$version/$name" -OutFile $zip
if ((Get-FileHash -LiteralPath $zip -Algorithm SHA256).Hash -ne '33a2a1d255cadded77346fc7f5de37dca21ba4bad0d9cae0235a50b3b703d6d9') {
  throw "PocketBase archive checksum mismatch."
}
Add-Type -AssemblyName System.IO.Compression.FileSystem
$archive = [IO.Compression.ZipFile]::OpenRead($zip)
try {
  [IO.Compression.ZipFileExtensions]::ExtractToFile($archive.GetEntry('pocketbase.exe'), $target)
} finally {
  $archive.Dispose()
}
& $target --version
