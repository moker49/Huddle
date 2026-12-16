export function hasCompleteLocalIdentity(user) {
  if (!user) {
    return false;
  }
  return (
    user.displayName.trim().length > 0 &&
    (user.tag.trim().length > 0 || user.phoneNumber.trim().length > 0)
  );
}
