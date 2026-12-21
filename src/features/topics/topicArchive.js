export function isTopicArchived(autoArchiveAt, now = Date.now()) {
  if (!autoArchiveAt) {
    return false;
  }
  const archiveTime = new Date(autoArchiveAt).getTime();
  return !Number.isNaN(archiveTime) && archiveTime <= now;
}
export function getNextTopicArchiveTime(topics, now = Date.now()) {
  const futureArchiveTimes = topics
    .map((topic) => (topic.autoArchiveAt ? new Date(topic.autoArchiveAt).getTime() : Number.NaN))
    .filter((archiveTime) => !Number.isNaN(archiveTime) && archiveTime > now);
  return futureArchiveTimes.length > 0 ? Math.min(...futureArchiveTimes) : undefined;
}
export function formatArchiveDate(value) {
  if (!value) return "";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "" : new Intl.DateTimeFormat(undefined, {
    month: "short", day: "numeric", year: "numeric", timeZone: "UTC",
  }).format(date);
}
