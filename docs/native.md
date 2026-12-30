# Huddle native clients

The Android app loads https://chat.efren.org/ in a single WebView. The hosted site owns authentication, routing, uploads, message delivery, Canvas permissions and editing locks. Changes to those features ship with the web deployment. Rebuild the APK when the shell changes. The old sticker-test project remains a standalone experiment.

## Install and update Android

- Install android/Huddle.apk on Android 11 or later with an up-to-date Android System WebView. Sign in again. Browser and PWA storage are separate from the app’s persistent WebView storage.
- From the repository root run `& .\android\build.ps1` in PowerShell. The script uses JDK 17 on PATH, ANDROID_HOME with platform 36 and Build Tools 36.0.0, and the locally cached Gradle 9.3.1 distribution. Put the Firebase Android config for org.efren.huddle in the ignored android/google-services.json file. The first build downloads Gradle plugins and Firebase Messaging dependencies.
- Back up the whole ignored android/.signing directory securely. Restore its original private key and password before building updates on a new machine. Never publish them. Keep package org.efren.huddle and increment versionCode in android/build.gradle for releases.
- Deploy web updates with `tools/deploy.ps1 -WebOnly`. Use the full deployment below for the first Android notification release. Keep older bridge versions working while older APKs are installed.

## Android notifications

1. Securely copy the Firebase service account JSON to C:\ProgramData\Huddle\pb_data\huddle-firebase-admin.json on the Windows server. Restrict access to administrators, SYSTEM and the HuddlePush service account (LocalService needs read access). Keep it out of the repository, staging share and APK.
2. Run .\tools\deploy.ps1 and then run update-huddle.bat on the server. The updater installs the device migration and restarts HuddlePush when its code changes. Restart HuddlePush if only credentials change. Check (Invoke-RestMethod http://127.0.0.1:8092/key).android on the server. True means the key file was loaded. Allow HTTPS to Google OAuth and FCM, and proxy /api/push/android and /api/push/rotate to PocketBase.
3. Install the signed APK on a device with Google Play services. Enable Notifications → This device, background the app and send a message from another account. Check grouped alerts, tap routing, suppression in an open chat, mute and sign-out. Browser and PWA subscriptions are independent. Disable the browser subscription on the phone if both deliver alerts.

FCM receives a short-lived data message with an AES-GCM encrypted preview. The backend and app share an installation key. Huddle can read notification contents. Firebase sees delivery metadata. The app registers after opt-in and reconciles the token on authenticated startup.

## Native boundary and iOS plan

| Area | Android v1 | Proposed iOS equivalent to test |
| --- | --- | --- |
| Shell | MainActivity.kt hosts a dark, full-window WebView. HTTPS navigation stays on the exact Huddle origin. User-initiated external HTTPS links open outside the app. DOM storage is enabled. File and content URL navigation, cleartext traffic and app backups are disabled. A failed main-frame load offers Retry. | Use WKWebView with persistent data storage and a main-frame navigation policy. Keep external URLs outside the privileged view. |
| Bridge | WebView appends HuddleAndroid/1 to its user agent and transfers one WebMessagePort to the Huddle origin after page load. Navigation closes the channel. No general JavaScript interface or filesystem API is exposed. | Implement a versioned adapter for WKWebView. Check the main frame and security origin on every script message. Reuse the same web handlers and payloads. |
| Layout | Transparent status and navigation bars with light system icons. The root consumes system and cutout insets. Only the keyboard shrinks the WebView. CSS reserves space for controls and lets the drawer and backdrop paint behind the bars. Rotation keeps the same WebView. | Extend the view to all edges. Test safeAreaInsets, scroll-view inset adjustment and keyboard resizing together. Reserve the keyboard height exactly once. |
| Keyboard images | InputConnection.commitContent reads a permission-scoped content URI on a worker thread, checks the image signature and enforces 10 MiB. PNG, JPEG, GIF and WebP are supported. The temporary grant is released after reading. | First test what the iOS sticker keyboard delivers to editable web elements. If necessary, prototype a UIKit text input with image item providers. Verify that a deliberate keyboard sticker can be distinguished from ordinary paste before enabling instant send. |
| Gallery and downloads | WebChromeClient opens the system document picker for image/video file inputs, including multiple selection. DownloadManager handles Huddle file URLs. Blob downloads such as exported Canvas images and GIPHY files still need a browser. | Test the WebKit file input, picker cancellation, protected downloads and sharing generated blobs. |
| Back | Android delegates to window.huddleBack(). Open dialogs, attachment menu and the app bar Back button take priority in that order. At the root Android backgrounds the task. | Connect native dismissal gestures to the same web action and preserve discard prompts. |
| Notifications | HuddlePush/1 uses Firebase Messaging over the native bridge. The installed PWA remains independent. | Plan device registration, notification permissions, tap routing and sign-out cleanup separately. |

## Bridge contract

The Android entry point is android/src/MainActivity.kt. The web entry point is src/web/native.js, imported at startup. The channel handshake is huddle-native-v1. The user agent selects the adapter. The exact target origin limits message delivery.

- Host to web `{"type":"insets","top":32,"right":0,"bottom":20,"left":0}` in CSS pixels. Bottom becomes zero while the keyboard occupies the bottom edge. Styles in src/web/style.css are scoped to data-native.
- Web to host sends a fresh UUID when a registered editor gains focus, or an empty string to disarm image delivery. The host captures that UUID when the keyboard commits the image. Both ends discard stale targets.
- Host to web `{"type":"image","target":"<uuid>","data":"image/png;base64,<bytes>"}`. Only a focused registered field consumes this as a File. The host never receives the account token and only requests navigation to a huddle on a notification tap.
- In src/web/chat.js a local sticker appears immediately in the thread. It uploads independently and enters the normal outbox automatically as a separate message, including any active reply. Draft text and queued attachments stay intact. Leaving the chat during upload cancels that upload. A failed upload requires choosing the sticker again. After upload the normal message retry rules apply.
- In src/web/canvasEditor.js the text editor finishes any nonempty text and adds the sticker as an image layer. The layer can be transformed immediately while GIF and WebP conversion to a still PNG and upload run in the background. Save waits for any included stickers to finish uploading. Save publishes the composition and Cancel can discard it. No separate chat message is sent.
- In chat, keyboard GIF files go into the attachment tray and wait for Send. Other keyboard images still send immediately. The bridge identifies the file format from its bytes, so a keyboard that delivers a GIF as WebP will trigger instant send. Ordinary paste, drag and drop, gallery selection and the in-app GIF picker retain their existing behavior.

## Device checks for each release

Chat displays keyboard stickers at up to 144 CSS pixels on their longest side and uses the original image to preserve transparency. The sender remembers sticker IDs for this session. Other clients and older messages use a transparency check on PNG and WebP photos up to 1024 pixels per side because the server stores no sticker flag.

1. Sign in, relaunch, rotate, and test drawer and backdrop coverage on both gesture and three-button navigation. Check composer placement with the keyboard open and closed.
2. Type a draft, queue a gallery image, then choose a keyboard sticker. Expect one separate message and an unchanged draft and tray. Choose a keyboard GIF and verify it stays in the tray until Send. Try a reply, repeated stickers and a focus change during delivery.
3. In Canvas, add text and select a keyboard sticker. Check layer placement, Save, Cancel and an animated sticker appearing as a still. Verify that chat received no separate message.
4. Test picker cancellation, multiple media, video playback, Back in dialogs, unsaved changes and linked huddles. Confirm that the browser and PWA still behave independently.

## Check the loaded frontend

Tap Build below Sign out in the drawer. The dialog compares the current document’s JavaScript and stylesheet filenames with a cache-bypassed request for the live homepage. On Android it also reports whether native insets arrived. Load latest performs a fresh navigation when the build differs.

Android 1.1 and later request the homepage with a unique launch query and a no-cache header when the activity starts or Retry is tapped. Resuming an existing activity keeps the current page and draft. The WebView still caches media and versioned assets normally. Starting with Android 1.2, launch is silent. The drawer still provides the build check on demand.
