export function getMessageDayKey(value) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return value;
  }
  return [date.getFullYear(), date.getMonth(), date.getDate()].join("-");
}
export function formatHuddleMessageDate(value, now = new Date()) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  const elapsed = Math.max(0, now.getTime() - date.getTime());
  if (elapsed < 60000) return "now";
  if (elapsed < 3600000) return Math.floor(elapsed / 60000) + " min";
  const day = (d) => Date.UTC(d.getFullYear(), d.getMonth(), d.getDate());
  const daysAgo = Math.round((day(now) - day(date)) / 86400000);
  if (daysAgo === 0) return new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit" }).format(date).toLowerCase();
  if (daysAgo === 1) return "Yesterday";
  if (daysAgo > 0 && daysAgo <= 6) return new Intl.DateTimeFormat("en-US", { weekday: "short" }).format(date);
  return new Intl.DateTimeFormat("en-US", {
    month: "short", day: "numeric",
    year: date.getFullYear() === now.getFullYear() ? undefined : "numeric",
  }).format(date);
}
export function formatMessageDay(value, now = new Date()) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return value;
  }
  return new Intl.DateTimeFormat("en-US", {
    month: "long",
    day: "numeric",
    year: date.getFullYear() === now.getFullYear() ? undefined : "numeric",
  }).format(date);
}
export function formatMessageTimestamp(value) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat("en-US", {
    hour: "numeric",
    minute: "2-digit",
  }).format(date);
}
