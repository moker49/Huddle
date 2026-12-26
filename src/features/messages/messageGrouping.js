export function groupMessages(messages) {
  return messages.reduce((groups, message) => {
    const previousGroup = groups.at(-1);
    const previousMessage = previousGroup?.messages.at(-1);
    if (previousGroup && previousMessage && canGroupMessages(previousMessage, message)) {
      previousGroup.messages.push(message);
      return groups;
    }
    groups.push({ messages: [message] });
    return groups;
  }, []);
}
function canGroupMessages(previousMessage, message) {
  return (
    previousMessage.kind === "user" &&
    message.kind === "user" &&
    previousMessage.authorId === message.authorId &&
    previousMessage.authorName === message.authorName &&
    !previousMessage.replyToMessageId &&
    !message.replyToMessageId &&
    Boolean(previousMessage.isDeleted) === Boolean(message.isDeleted) &&
    Boolean(previousMessage.editedAt) === Boolean(message.editedAt) &&
    Boolean(previousMessage.isUnread) === Boolean(message.isUnread) &&
    getMessageMinute(previousMessage.createdAt) === getMessageMinute(message.createdAt)
  );
}
function getMessageMinute(createdAt) {
  const timestamp = new Date(createdAt).getTime();
  return Number.isNaN(timestamp) ? createdAt : Math.floor(timestamp / 60_000);
}

export function groupGalleries(messages) {
  const roots = new Map();
  const result = [];
  for (const message of messages) {
    const root = roots.get(message.galleryRoot);
    if (!root) {
      const row = { ...message };
      roots.set(row.id, row);
      result.push(row);
      continue;
    }
    root.attachments = [...root.attachments, ...message.attachments];
    root.isUnread ||= message.isUnread;
  }
  return result;
}
