export function searchFields(message,previewTitle) {
  return [
    message.body,
    ...(message.poll?.answers || []).map(answer => answer.text),
    ...(message.attachments || []).filter(item => item.type === "file").map(file => file.name),
    previewTitle,
  ].filter(Boolean);
}

export function cachedMatches(rows,query,pins,previewTitle) {
  const term = query.toLowerCase();
  const hits = [];
  for (const m of rows) {
    if (m.isDeleted || m.kind === "system" || (pins && !pins.has(m.id))) continue;
    if (searchFields(m,previewTitle(m)).some(field => field.toLowerCase().includes(term))) hits.push(m.id);
  }
  return hits.reverse();
}

// Keep the whole gallery when a page boundary falls inside it.
export function historySlice(rows,start,end) {
  start = Math.max(0,start);
  end = Math.min(rows.length,end);
  while (start > 0 && rows[start]?.galleryRoot) start--;
  while (end < rows.length && rows[end].galleryRoot) end++;
  return {rows:rows.slice(start,end),older:start>0,newer:end<rows.length};
}

export function searchPattern(query) {
  return query ? new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g,"\\$&"),"gi") : null;
}
