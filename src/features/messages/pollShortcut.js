// The topic lists polls newest first. Loaded messages are the newest window,
// in chronological order, and include optimistic votes, closures and deletions.
export function pollShortcutTarget(activePolls = [], byId, userId) {
  let newest;
  for (let i = activePolls.length - 1; i >= 0; i--) {
    const poll = activePolls[i];
    if (byId.has(poll.id)) continue;
    if (!poll.voted) return poll;
    newest = poll;
  }
  for (const message of byId.values()) {
    if (!message.poll || message.poll.ended || message.isDeleted || message.status) continue;
    const voted = !!message.poll.votes[userId];
    newest = {id:message.id, question:message.body, voted};
    if (!voted) return newest;
  }
  return newest;
}
