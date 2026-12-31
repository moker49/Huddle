# Huddle

A web messenger built with HTML, CSS, JavaScript modules and PocketBase. Vite serves the browser app locally and builds static assets. PocketBase handles phone/password accounts, the SQLite database, server-side rules and realtime events.

## Start on Windows x64

Install Node 22.13 or a newer supported 22.x release, then run these commands from the project root in PowerShell.

```powershell
npm ci
npm ci --prefix backend/push
.\backend\install.ps1
npm start
```

Run the installer only once per checkout. It downloads PocketBase 0.40.6 and checks the release archive SHA-256 before extracting the executable. On other platforms, place the matching [PocketBase release](https://github.com/pocketbase/pocketbase/releases/tag/v0.40.6) executable at `backend/pocketbase`.

Open the local [PocketBase dashboard](http://127.0.0.1:8090/_/) as a superuser, then open the `registration_settings` collection. The first migration creates one enabled record with a random secret. Share a link in this form, substituting that secret and your accessible app URL.

`http://home:8081/#invite=SECRET`

A friend opens the link and supplies a display name, phone number and password on the registration page. Ordinary app visits show sign-in. The registration link can be reused. To rotate it, replace the secret in the dashboard with a new long random value. To disable registration, turn off `enabled` on the record. Existing accounts can still sign in.

Unknown phone numbers create ghost members. Registration with a matching number upgrades that identity and grants its huddle history. Numbers are not verified yet. Keep the link within the trusted group. The prototype has no password recovery or signed-in phone-number changes.

Existing accounts with a phone number can sign in using that number and their existing password. If an old account has no phone number, a superuser must assign the same unique `#digits` value to its user and profile records in the dashboard before it can sign in. Back up the database first.

## LAN and Tailscale

Running `npm start` also serves a built copy of Huddle on these IPv4 addresses.

| Network | App URL | Allowed sources |
| --- | --- | --- |
| Ethernet LAN | http://192.168.1.2:8081 | 192.168.1.0/24 |
| Tailscale | http://home:8081 or http://100.124.203.76:8081 | 100.64.0.0/10, subject to tailnet access rules |

The listeners serve the frontend and proxy the app's sign-in, registration, session, messaging and realtime requests. The dashboard and PocketBase port 8090 stay on loopback. Registration requires the active link. Use the LAN address only on a trusted network because it uses plain HTTP. Prefer the Tailscale address for encrypted transport between devices.

Restart after frontend changes to refresh the network build. The local Vite address still supports live development. If a listed address is unavailable at startup, its listener is skipped. Update [the network settings](tools/network.js) if the host address or subnet changes.

## Runtime and data

- PocketBase limits password sign-in to 20 requests per minute and registration to 10 per minute per observed IP. Behind IIS, without trusted proxy configuration, requests share the proxy's IP and therefore share these limits. Do not trust forwarded IP headers until IIS is configured to replace client-supplied values and the full proxy chain is verified. The limits are adjustable in PocketBase settings and reset on backend restart; they are not account-based limits. The sign-in screen reports HTTP 429 as too many attempts. PocketBase's dashboard logs show failed requests and rate-limit responses when activity logging is enabled; review them periodically. Request URLs are logged, so never put passwords or invitation secrets in query strings.
- For IIS client IP forwarding, first confirm IIS receives connections directly from clients: an upstream proxy or CDN changes the meaning of `REMOTE_ADDR`. Copy `tools/configure-iis-client-ip.ps1` to the server and run it from an elevated PowerShell with `-WebConfig` pointing to the site's local web.config. It allows `HTTP_X_HUDDLE_CLIENT_IP` in IIS URL Rewrite and changes the API rule to replace that header with `REMOTE_ADDR`, saving a backup of web.config. It expects the rule name `Proxy API to PocketBase` and target `http://127.0.0.1:8090/{R:0}`. Keep PocketBase port 8090 restricted to the local host, and ensure other untrusted processes or containers cannot reach it directly: PocketBase trusts the configured header even from direct clients.
- After the IIS rule is in place, in PocketBase Settings → Application → trusted proxy settings, set the only trusted IP header to `X-Huddle-Client-IP`. Check PocketBase request logs from two different client IPs, then repeat with a forged `X-Huddle-Client-IP` request header and confirm the logged client IP does not change. Test that exhausting one IP's limit does not block the other. If IIS is behind another proxy, if the header can be spoofed, or if addresses do not match, remove the trusted header until the proxy chain is fixed. Clients behind the same NAT still share an IP and limit.
- `npm start` runs PocketBase on loopback port 8090 and Vite on port 8081. Vite proxies `/api`, including realtime requests. No credentials or environment file are needed.
- PocketBase applies [migrations](backend/pb_migrations) on startup. Restart after changes to [server hooks](backend/pb_hooks).
- `backend/pb_data/` contains the local database and private application data. It is excluded from Git. Back it up before upgrades. Keep the executable and data directory outside the public web root.
- The local [PocketBase dashboard](http://127.0.0.1:8090/_/) uses a separate superuser account. To administer the instance, use the first-run setup link printed in your terminal. Regular Huddle accounts require no admin privileges.

### Shared storage

All huddles share a [100 GB server budget](backend/pb_hooks/mediaCleanup.js) of 100,000,000,000 bytes. It covers pending uploads, attached files, media thumbnails, canvas layers, editable strokes, remix previews, stored GIF metadata and cached web previews. Text messages, captions, replies and reactions stay in history. Allow additional disk space for that history, database overhead, logs, backups and temporary uploads. SQLite can reuse freed pages without shrinking the database file.

Uploads and canvas saves reclaim the oldest eligible content across huddles as needed. A canvas ages from its last save. Its layers and preview expire together, with shared images counted once. Active canvas edits protect the composition and original photo. Original photos become eligible for separate eviction once the canvas expires.

New photo uploads, video posters and flattened canvas previews include an inline image up to 80 px, a warm preview up to 360 px and an in-chat image up to 1080 px on the longest side. The encoder targets 2, 20 and 180 KiB respectively. It uses WebP with a transparent PNG fallback. Small JPEG and PNG originals can serve directly as previews. Home warmup fetches the visible huddles before downloading warm previews. The chat loads higher detail near the viewport. Opening the viewer requests the original or renders the full canvas. Existing media keeps its saved previews.

Each paste generates a fresh web preview. The Node service accepts JPEG, PNG, WebP and GIF sources up to 16 MiB and 48 megapixels. It keeps one frame, scales the longest side to at most 320 pixels and encodes WebP up to 30 KiB. Images that fail these checks are omitted. Sending binds its title, description and image to that message. Chat warmup reads saved snapshots for the opening viewport without contacting external sites. Sent previews have no time limit. Deleting a message, changing its URL or evicting its snapshot releases the preview. A missing preview leaves a clickable URL. For older messages, migration retains matching cards still in the previous URL cache.

The server holds up to 128 unbound previews for up to 24 hours and skips saving speculative previews when space is tight. A five-minute cleanup job checks the quota and clears stale drafts and abandoned uploads older than a day.

## Routine Windows deployment

For an existing native HuddlePocketBase installation, run the following from the project root on the development machine.

```powershell
.\tools\deploy.ps1
```

This publishes the web app to IIS and stages the PocketBase hooks and migrations in `\\server\Server\docker\chat`. After the command finishes, run `update-huddle.bat` locally on the server from that directory. Accept the elevation prompt. The updater verifies the staged files, backs up changed files, and restarts PocketBase only when needed. It checks the health endpoint and restores files on failure. Back up the database before applying migrations because restoring files cannot undo schema or data changes.

- Use `-WebOnly` for frontend changes. No server step is needed.
- Use `-BackendOnly` to stage just hooks and migrations, then run the same server launcher. For changes that require the new API before the web app goes live, apply the backend first and follow with `-WebOnly`.
- Use `-WhatIf` to preview targets. Override the IIS and staging paths with `-Destination` and `-BackendDestination` respectively.
- The updater leaves unlisted files, the push sender, and runtime binaries alone. Review removed or renamed hooks separately. Reserve `tools\deploy-native.ps1` and `migrate-native.bat` for initial migration from Docker to native Windows services.

## Verification and deployment

- Huddle can be installed from its HTTPS site using the browser's install option (on iPhone, use Safari's Share → Add to Home Screen). To receive background notifications, sign in, open Profile and enable Notifications. Each device must opt in separately; iPhone and iPad require a Home Screen app on iOS/iPadOS 16.4 or later. Notifications show the huddle name and up to four distinct unread message authors, ordered by their oldest unread message, and tapping opens that huddle. Notifications can reveal those names on the lock screen. They are suppressed or cleared while that huddle is visible where supported by the device. On devices supporting app badges, the badge shows the total unread count across active huddles; updates while closed depend on push delivery. This version does not provide offline messages. IIS must serve `.json`, `.js` and `.png` files.
- **Windows Server with Linux Docker containers:** Run `.\tools\deploy-backend.ps1` in PowerShell (or double-click `tools\deploy-backend.bat`) on the development machine to build and deploy the frontend and copy the backend to `\\server\Server\docker\chat`. Use `-Destination` to change the backend directory or `-WhatIf` to preview. On the server, run `run_container.bat` from that directory. Docker must be running with Linux container support, and the server needs internet access to build the image. The image targets x86-64 and includes PocketBase, hooks, migrations and the push sender. Deployments reuse the `backend` directory. The script stops if it finds extra hook or migration files there; review those files before removing them. Existing release directories are left in place. Do not run the server launcher while a deployment is copying files.
- The runner builds the image, replaces the `huddle-pocketbase` container, and stores its database in the persistent Docker volume `huddle-pocketbase-data`. It binds `127.0.0.1:8090` for IIS on the same machine. Use `-Port`, `-ContainerName`, or `-VolumeName` to change these defaults; keep the volume name consistent across deployments. The script attempts to restore the previous container if startup fails, but database migrations cannot automatically be reversed. Back up the volume before upgrades and test restoration. The build downloads a pinned PocketBase release over HTTPS without separately verifying its archive checksum.
- The same volume contains the generated Web Push signing key; preserve it when restoring or moving the database so existing devices remain subscribed. The sender uses outbound HTTPS to browser push services. Delivery is best effort: a push failure does not prevent saving a message. Browser and OS notification settings can suppress or delay delivery. Sign-out removes the current device subscription. Expired subscriptions are not yet automatically removed.
- On first startup, inspect `docker logs huddle-pocketbase` for the superuser setup link. Keep the dashboard private when setting up the IIS proxy. IIS routing is a separate step; the frontend cannot use the backend through IIS until `/api/*` is proxied, including realtime streaming. Redeploy by running the deployment script and then the server launcher again. Old images remain available for manual cleanup.
- `npm test` runs JavaScript unit tests.
- `npm run test:integration` runs a separate PocketBase process on loopback port 18091, creates temporary accounts, tests access and messaging, and discards the test database.
- `npm run build` writes the browser app to `dist/`. The backend must run separately. For a local production-build preview, stop the development servers and run `npm run preview` at [port 8090](http://127.0.0.1:8090). This uses the same local database.
- To build and copy the frontend to the existing IIS share, run `.\tools\deploy.ps1 -WebOnly` in PowerShell. It defaults to `\\server\Server\chat`; use `-Destination '\\server\Server\chat'` to specify a different directory, or `-WhatIf` to preview. The destination must already contain `web.config`, which is preserved. Existing files are not deleted, so old hashed assets can accumulate. Run `npm ci` first when dependencies are not installed.
- The IIS host must separately proxy `/api/*` to the running PocketBase backend, including streaming for `/api/realtime`; copying the frontend does not install or start PocketBase. Ensure the existing IIS configuration has the HTTPS and SPA routing rules needed by the site. The build uses `VITE_POCKETBASE_URL` if set, including via Vite environment files.
- For a separate web host, serve only `dist/` over HTTPS. Proxy `/api/*` to PocketBase before applying SPA rewrites and allow streaming for `/api/realtime`. Alternatively set `VITE_POCKETBASE_URL` to the public backend origin at build time. Configure the server's allowed origins accordingly. Keep the admin dashboard private.
- Before public use, review registration, verification, rate limits, backups, and email delivery. This checkout is configured for local prototyping.

## Project map

| Location | Responsibility |
| --- | --- |
| [src/web](src/web) | Browser navigation, sign-in, screens and CSS |
| [src/features](src/features) and [src/models](src/models) | Shared identity, membership, topic and message logic |
| [src/services](src/services) | PocketBase adapter, domain operations, browser drafts and local test implementations |
| [backend](backend) | Database schema, request validation, authorization and transactions |
| [tools](tools) | Development startup and integration checks |

See [architecture](docs/architecture.md), [product](docs/product.md), [design system](docs/design-system.md), [coding standards](docs/coding-standards.md) and [roadmap](docs/roadmap.md).
