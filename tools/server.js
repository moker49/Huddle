import { spawn } from "node:child_process";
import { resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { existsSync } from "node:fs";

export async function startBackend(port, dir) {
  const binary = resolve("backend", process.platform === "win32" ? "pocketbase.exe" : "pocketbase");
  if (!existsSync(binary)) throw Error("Install PocketBase first. See README.md.");
  const endpoint = "127.0.0.1:" + port;
  const child = spawn(
    binary,
    [
      "serve",
      "--http=" + endpoint,
      "--hooksWatch=false",
      "--hooksDir=" + resolve("backend/pb_hooks"),
      "--migrationsDir=" + resolve("backend/pb_migrations"),
      "--origins=http://localhost:8081,http://127.0.0.1:8081",
      ...(dir ? ["--dir=" + dir] : []),
    ],
    { windowsHide: true, stdio: dir ? ["ignore", "pipe", "pipe"] : "inherit" },
  );
  // Keep one-time administrator setup links out of test output.
  child.stdout?.resume();
  child.stderr?.resume();
  const stop = () => child.kill();
  process.once("exit", stop);
  for (let i = 0; i < 100; i++) {
    await delay(100);
    if (child.exitCode !== null)
      throw Error("PocketBase failed to start. Check port " + port + " and migrations.");
    const res = await fetch("http://" + endpoint + "/api/health").catch(() => null);
    if (res?.ok) return child;
  }
  stop();
  throw Error("PocketBase did not become ready.");
}
