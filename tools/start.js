import { createServer } from "vite";
import { createServer as httpServer } from "node:http";
import { handlePreview } from "../backend/push/linkPreview.cjs";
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
// Production serves this endpoint alongside push delivery.
const previews = httpServer((req,res) => {
  if (req.method === "POST" && req.url === "/preview") return handlePreview(req,res);
  res.writeHead(404).end();
});
previews.on("error", error => {
  if (error.code !== "EADDRINUSE") console.warn("Local previews unavailable",error.message);
});
previews.listen(8092,"127.0.0.1");
const vite = await createServer();
await vite.listen();
vite.printUrls();
const closeNetwork = await startNetwork();
backend.once("exit", () => {
  previews.close();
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
