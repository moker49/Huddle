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
$out = New-Item -ItemType Directory -Force -Path build
$key = "$out\debug.jks"
if (!(Test-Path $key)) {
    Invoke-BuildStep keytool -genkeypair -keystore $key -alias androiddebugkey -keyalg RSA -keysize 2048 -validity 10000 -storepass android -keypass android -dname 'CN=Android Debug'
}
Invoke-BuildStep java -cp "$lib\*" org.jetbrains.kotlin.cli.jvm.K2JVMCompiler -no-stdlib -no-reflect -classpath "$android;$stdlib" -jvm-target 1.8 -d build/app.jar MainActivity.kt
Invoke-BuildStep java -cp "$tools\lib\d8.jar" com.android.tools.r8.R8 --release --min-api 25 --lib $android --pg-conf rules.pro --output build build/app.jar $stdlib
Invoke-BuildStep "$tools\aapt2.exe" link -I $android --manifest AndroidManifest.xml -o build/base.apk
Invoke-BuildStep jar uf build/base.apk -C build classes.dex
Invoke-BuildStep "$tools\zipalign.exe" -f 4 build/base.apk build/aligned.apk
Invoke-BuildStep "$tools\apksigner.bat" sign --ks $key --ks-pass pass:android --out HuddleStickerTest.apk build/aligned.apk
Invoke-BuildStep "$tools\apksigner.bat" verify --verbose HuddleStickerTest.apk
Get-Item HuddleStickerTest.apk | Select-Object FullName,Length
