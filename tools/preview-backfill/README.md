# One-time preview backfill

Use on the native Windows Huddle server with local PocketBase storage. Install the normal preview-tier release first and let it start so the database migration runs. Have a current backup of the entire pb_data folder.

Extract this folder locally, outside the app and web root. Open an administrator PowerShell window here.

1. Run `powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\run.ps1` for a read-only count by type. It counts candidates without decoding files.
2. During a maintenance window run `powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\run.ps1 -Apply`. Leave the window open. The API is offline during processing. The script restarts HuddlePocketBase and checks its health even if conversion fails. If the process is forcibly terminated, check the service and run `Start-Service HuddlePocketBase` if needed.
3. Review skipped IDs and reload the app to refresh old poster URLs. Rerunning skips completed records. Delete the extracted folder and zip when finished. No scheduled job or app endpoint is installed.

The tool uses the deployed Node, Sharp and PocketBase binaries. It processes 32 records at a time and saves through PocketBase. Originals, drawing data and timestamps stay intact. New previews replace legacy poster files. The shared storage count is updated without evicting uploads.

Videos use their existing poster frame. Unsupported images can fall back to a saved poster. Missing originals, unreadable sources, videos without usable posters and records exceeding the storage cap are skipped. Canvases require an existing flattened image. External GIFs, link snapshots and ordinary file attachments are outside this backfill.
