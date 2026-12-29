import { formatPublicIdentifier } from "./identifierDisplay.js";
export function getConnectionDisplayName(connection) {
  return (
    connection.displayName.trim() ||
    formatPublicIdentifier(connection.tag || "") ||
    formatPublicIdentifier(connection.phoneNumber)
  );
}
export function connectionMatchesText(connection, normalizedQuery) {
  if (!normalizedQuery) {
    return false;
  }
  return (
    getConnectionDisplayName(connection).toLocaleLowerCase().startsWith(normalizedQuery) ||
    connection.tag.toLocaleLowerCase().startsWith(normalizedQuery) ||
    connection.phoneNumber.toLocaleLowerCase().startsWith(normalizedQuery)
  );
}

export function networkMatchesSearch(connection, query) {
  const search = query.trim().toLocaleLowerCase();
  if (!search) return true;
  return (
    getConnectionDisplayName(connection).toLocaleLowerCase().includes(search) ||
    formatPublicIdentifier(connection.phoneNumber).toLocaleLowerCase().includes(search)
  );
}
