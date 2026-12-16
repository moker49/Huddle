export function getGoogleAvatarUrl(session) {
  const metadata = session?.user.user_metadata;
  const avatarUrl = metadata?.avatar_url ?? metadata?.picture;
  return typeof avatarUrl === "string" ? avatarUrl : "";
}
