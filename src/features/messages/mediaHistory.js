// Compare only content that changes a media filter. Read receipts, votes and
// reactions arrive on the same subscription and shouldn't reload the gallery.
export function mediaHistoryChanges() {
  let previous;
  return (messages,older = false) => {
    const current = new Map();
    const changed = new Set();
    for (const message of messages) {
      const fields = {gallery:"",gifs:"",files:"",links:""};
      if (!message.isDeleted && message.kind !== "system") {
        if (message.canvas) fields.gallery = message.canvasPreview?.id || "canvas";
        if (/https?:\/\/|www\./i.test(message.body)) fields.links = message.body;
        for (const file of message.attachments) {
          if (file.expired) continue;
          if (file.type === "huddle") fields.links += JSON.stringify(file);
          else if (file.type === "giphy") fields.gifs += file.id;
          else if (file.type === "file") fields.files += file.id;
          else if (!message.canvas) fields.gallery += file.id;
        }
      }
      current.set(message.id,fields);
      const prior = previous?.get(message.id);
      if (!previous || (older && !prior)) continue;
      for (const key in fields) if (fields[key] !== (prior?.[key] ?? "")) changed.add(key);
    }
    previous = current;
    return changed;
  };
}
