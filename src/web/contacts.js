import { connectionService } from "../services/connectionService.js";
import { onDataUpdate } from "../services/pocketbase.js";
import { report } from "./ui.js";

// Start loading on navigation. A screen can mount before or after the first result.
export function watchContacts(signal) {
  let latest, display;
  let version = 0;
  async function refresh() {
    const request = ++version;
    try {
      const people = await connectionService.listConnections();
      if (signal.aborted || request !== version) return;
      latest = people;
      display?.(people);
    } catch (error) {
      if (signal.aborted || request !== version) return;
      report(error);
      if (!latest) {
        latest = null;
        display?.(null);
      }
    }
  }
  const stop = onDataUpdate(action => {
    if (action === "contacts") refresh();
  });
  signal.addEventListener("abort", stop, { once: true });
  refresh();
  return {
    refresh,
    get current() { return latest; },
    showWith(render) {
      display = render;
      if (latest !== undefined) display(latest);
    },
  };
}
