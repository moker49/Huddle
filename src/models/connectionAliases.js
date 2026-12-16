export function getConnectionMemberAliases(connection) {
  return [
    connection.id,
    connection.tag,
    connection.phoneNumber,
    connection.tag ? `tag:${connection.tag}` : "",
    connection.phoneNumber ? `phone:${connection.phoneNumber}` : "",
  ].filter(Boolean);
}
