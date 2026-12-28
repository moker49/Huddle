export function mediaLimitError(selected, files) {
  const existing = [...selected.values()].filter(item => item.type !== "huddle");
  if (existing.length + files.length > 30) return "Choose up to 30 photos or videos per message.";
  const bytes = [...existing, ...files].reduce((total, file) => total + (file.size || 0), 0);
  if (bytes > 250 * 1048576) return "Photos and videos must total 250 MB or less per message.";
}
