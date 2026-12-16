import { getDirectoryUserIdForIdentifier } from "./directoryUsers.js";
export function topicIsVisibleToUser(topic, localUser, directoryUsers) {
  const localMemberIds = getLocalMemberIds(localUser, directoryUsers);
  return topic.memberIds.some((memberId) => localMemberIds.has(memberId));
}
export function getLocalMemberIds(localUser, directoryUsers) {
  const memberIds = new Set([localUser.id]);
  const directoryIds = [
    getDirectoryUserIdForIdentifier(directoryUsers, localUser.tag),
    getDirectoryUserIdForIdentifier(directoryUsers, localUser.phoneNumber),
  ];
  directoryIds.forEach((directoryId) => {
    if (directoryId) {
      memberIds.add(directoryId);
    }
  });
  if (localUser.phoneNumber) {
    memberIds.add(localUser.phoneNumber);
    memberIds.add(`phone:${localUser.phoneNumber}`);
  }
  return memberIds;
}
