export function isProfileLoadingForAccount({ accountId, isLoading, loadedAccountId }) {
  return Boolean(accountId && (isLoading || loadedAccountId !== accountId));
}
