import { createServer } from "vite";
import { startBackend } from "./server.js";
import { startNetwork } from "./network.js";

// Avoid launching a second database process when Huddle is already running.
const current = await fetch("http://127.0.0.1:8081/", {
  signal: AbortSignal.timeout(1000),
}).catch(() => null);
if (current) {
  const isHuddle = (await current.text()).includes("<title>Huddle</title>");
  if (isHuddle) console.log("Huddle is already running at http://127.0.0.1:8081/");
  else console.error("Another server is using port 8081.");
  process.exit(isHuddle ? 0 : 1);
}

const backend = await startBackend(8090);
const vite = await createServer();
await vite.listen();
vite.printUrls();
const closeNetwork = await startNetwork();
backend.once("exit", () => {
  closeNetwork();
  vite.close();
});
for (const signal of ["SIGINT", "SIGTERM"])
  process.once(signal, async () => {
    closeNetwork();
    backend.kill();
    await vite.close();
    process.exit();
  });
