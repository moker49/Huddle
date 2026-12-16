import { createServer } from "vite";
import { startBackend } from "./server.js";

const backend = await startBackend(8090);
const vite = await createServer();
await vite.listen();
vite.printUrls();
backend.once("exit", () => vite.close());
for (const signal of ["SIGINT", "SIGTERM"])
  process.once(signal, async () => {
    await vite.close();
    backend.kill();
    process.exit();
  });
