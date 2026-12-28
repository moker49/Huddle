$ErrorActionPreference = 'Stop'
Set-Location $PSScriptRoot
$sdk = $env:ANDROID_HOME
$tools = Join-Path $sdk 'build-tools\36.0.0'
$android = Join-Path $sdk 'platforms\android-36\android.jar'
$compiler = Get-ChildItem "$env:USERPROFILE\.gradle\wrapper\dists\gradle-9.3.1-bin\*\gradle-9.3.1\lib\kotlin-compiler-embeddable-*.jar" | Select-Object -First 1
$lib = $compiler.DirectoryName
$stdlib = (Get-ChildItem "$lib\kotlin-stdlib-*.jar" | Select-Object -First 1).FullName
function Invoke-BuildStep($exe) {
    & $exe @args
    if ($LASTEXITCODE) { throw "$exe failed with $LASTEXITCODE" }
}
New-Item -ItemType Directory -Force -Path build | Out-Null
$key = '.signing\huddle.p12'
$password = '.signing\password'
if (!(Test-Path .signing) -and !(Test-Path Huddle.apk)) {
    New-Item -ItemType Directory .signing | Out-Null
    Set-Content $password ([guid]::NewGuid().ToString('N')) -Encoding Ascii

    Invoke-BuildStep keytool -genkeypair -keystore $key -storetype PKCS12 -alias huddle -keyalg RSA -keysize 3072 -validity 10000 '-storepass:file' $password -dname 'CN=Huddle'
}
if (!(Test-Path $key)) { throw 'Restore the original Huddle signing key.' }
Invoke-BuildStep java -cp "$lib\*" org.jetbrains.kotlin.cli.jvm.K2JVMCompiler -no-stdlib -no-reflect -classpath "$android;$stdlib" -jvm-target 1.8 -d build/app.jar MainActivity.kt
Invoke-BuildStep java -cp "$tools\lib\d8.jar" com.android.tools.r8.R8 --release --min-api 30 --lib $android --pg-conf rules.pro --output build build/app.jar $stdlib
New-Item -ItemType Directory -Force build/res/drawable-xxxhdpi | Out-Null
Copy-Item ../public/icon-192.png build/res/drawable-xxxhdpi/ic_launcher.png
Invoke-BuildStep "$tools\aapt2.exe" compile --dir build/res -o build/resources.zip
Invoke-BuildStep "$tools\aapt2.exe" link -I $android --manifest AndroidManifest.xml -o build/base.apk build/resources.zip
Invoke-BuildStep jar uf build/base.apk -C build classes.dex
Invoke-BuildStep "$tools\zipalign.exe" -f 4 build/base.apk build/aligned.apk
Invoke-BuildStep "$tools\apksigner.bat" sign --ks $key --ks-pass file:$password --out Huddle.apk build/aligned.apk
Invoke-BuildStep "$tools\apksigner.bat" verify --verbose Huddle.apk
Get-Item Huddle.apk | Select-Object FullName,Length

