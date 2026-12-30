$ErrorActionPreference = 'Stop'
Set-Location $PSScriptRoot
if (!(Test-Path '.signing\huddle.p12')) { throw 'Restore the original Huddle signing key.' }
if (!(Test-Path 'google-services.json')) { throw 'Download google-services.json for org.efren.huddle.' }
$gradle = Get-ChildItem "$env:USERPROFILE\.gradle\wrapper\dists\gradle-9.3.1-bin\*\gradle-9.3.1\bin\gradle.bat" | Select-Object -First 1
if (!$gradle) { throw 'Install Gradle 9.3.1 via the Gradle wrapper.' }
New-Item -ItemType Directory -Force icons/drawable-xxxhdpi | Out-Null
Copy-Item ../public/icon-192.png icons/drawable-xxxhdpi/ic_launcher.png
Copy-Item ../public/notification-transparent.png icons/drawable-xxxhdpi/ic_notification.png
& $gradle.FullName assembleRelease --console plain
if ($LASTEXITCODE) { throw 'Android build failed.' }
$apk = 'build/outputs/apk/release/Huddle-release.apk'
& "$env:ANDROID_HOME\build-tools\36.0.0\apksigner.bat" verify --verbose $apk
if ($LASTEXITCODE) { throw 'APK signature verification failed.' }
Copy-Item $apk Huddle.apk -Force
Get-Item Huddle.apk | Select-Object FullName,Length
