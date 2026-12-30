export function mediaLimitError(selected, files) {
  if (files.some(file => file.size > 250 * 1048576)) return "File too large. 250MB limit.";
  const existing = [...selected.values()].filter(item => item.type !== "huddle");
  if (existing.length + files.length > 30) return "Choose up to 30 photos or videos per message.";
  const bytes = [...existing, ...files].reduce((total, file) => total + (file.size || 0), 0);
  if (bytes > 250 * 1048576) return "Choose fewer files to stay within 250 MB per message.";
}
