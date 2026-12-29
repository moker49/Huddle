import { getConnectionMemberAliases } from "../../models/connectionAliases.js";
export const maxTopicTitleLength = 80;
export function getTopicFormValidation({ autoArchiveDate, selectedConnectionIds, title }) {
  const trimmedTitle = title.trim();
  const parsedAutoArchiveAt = parseAutoArchiveDate(autoArchiveDate);
  const autoArchiveIsInvalid = autoArchiveDate.trim().length > 0 && !parsedAutoArchiveAt;
  const hasRequiredSubmitFields = trimmedTitle.length > 0 && selectedConnectionIds.length > 0;
  return {
    autoArchiveIsInvalid,
    hasRequiredSubmitFields,
    isOverTitleLimit: title.length > maxTopicTitleLength,
    parsedAutoArchiveAt,
    trimmedTitle,
  };
}
// A tag, phone number and account ID can all refer to the same contact.
export function createMemberLookup(connections) {
  const byAlias = new Map();
  connections.forEach((connection, index) => {
    for (const alias of getConnectionMemberAliases(connection)) {
      const key = normalizeMemberAlias(alias);
      if (!byAlias.has(key)) byAlias.set(key, []);
      byAlias.get(key).push(index);
    }
  });
  return memberIds => {
    const indices = new Set();
    for (const id of memberIds) {
      for (const index of byAlias.get(normalizeMemberAlias(id)) || []) indices.add(index);
    }
    return [...indices].sort((a, b) => a - b).map(index => connections[index]);
  };
}
export function getConnectionIdsForTopicMemberIds(topicMemberIds, connections) {
  return createMemberLookup(connections)(topicMemberIds).map(connection => connection.id);
}
export function getTopicMemberIdsWithoutConnections(topicMemberIds, connections) {
  const connectionAliases = new Set(
    connections.flatMap(getConnectionMemberAliases).map(normalizeMemberAlias),
  );
  return topicMemberIds.filter(
    (memberId) => !connectionAliases.has(normalizeMemberAlias(memberId)),
  );
}
export function parseAutoArchiveDate(value) {
  const trimmedValue = value.trim();
  if (!trimmedValue) {
    return undefined;
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(trimmedValue)) {
    return null;
  }
  const date = new Date(`${trimmedValue}T23:59:59.999Z`);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}
function normalizeMemberAlias(value) {
  return value.trim().toLocaleLowerCase();
}
