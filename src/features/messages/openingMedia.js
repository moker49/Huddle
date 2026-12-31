import { groupGalleries } from "./messageGrouping.js";

// Estimate the opening viewport without constructing a second, hidden chat.
// The unread divider is centered. A caught-up conversation opens at the bottom.
export function openingMedia(messages, height, width) {
  const rows = groupGalleries(messages);
  const unread = rows.findIndex(row => row.isUnread);
  const galleryWidth = Math.min(390, Math.max(1, width - 100));
  function scan(index, step, remaining) {
    const items = [];
    for (let i = index; rows[i] && remaining > 0; i += step) {
      const row = rows[i];
      const files = row.attachments || [];
      const media = files.filter(file => file.type === "photo" || file.type === "video");
      if (!row.isDeleted) {
        if (row.canvas) {
          if (row.canvasPreview) items.push(row.canvasPreview);
        } else {
          if (row.linkPreview && !row.previewPending)
            items.push({type:"web-preview",id:row.id,topicId:row.topicId,linkPreview:row.linkPreview});
          // A large gallery can span many screens. Include a spare row for layout differences.
          const limit = 3 * (Math.ceil(remaining / (galleryWidth / 3)) + 1);
          items.push(...(step < 0 ? media.reverse() : media).slice(0, limit));
          items.push(...files.filter(file => file.type === "giphy"));
        }
      }
      remaining -= 42;
      if (!row.canvas) remaining -= Math.floor((row.body?.length || 0) / 40) * 22;
      if (row.isDeleted) continue;
      if (!row.canvas && row.linkPreview) remaining -= 80;
      if (row.canvas) {
        const preview = row.canvasPreview;
        remaining -= preview ? Math.min(height * 0.55, Math.min(galleryWidth, preview.width) * preview.height / preview.width)
          : Math.min(320, galleryWidth);
      } else if (media.length > 1) remaining -= galleryWidth * (media.length === 2 ? 0.625 : 1);
      else if (media.length === 1) {
        const file = media[0];
        const ratio = file.width && file.height ? file.width / file.height : 4 / 3;
        remaining -= Math.min(height / 2, galleryWidth / ratio);
      }
      for (const file of files) {
        if (file.type === "giphy") remaining -= 200;
        if (file.type === "huddle" || file.type === "file") remaining -= 64;
      }
    }
    return { items, spare: Math.max(0, remaining) };
  }
  const space = Math.max(0, height - 100);
  if (unread < 0) return scan(rows.length - 1, -1, space).items;
  // Near the ends the divider cannot center, so use the spare room on the other side.
  let below = scan(unread, 1, space / 2);
  const above = scan(unread - 1, -1, space / 2 + below.spare);
  if (above.spare && !below.spare) below = scan(unread, 1, space / 2 + above.spare);
  return below.items.concat(above.items);
}
