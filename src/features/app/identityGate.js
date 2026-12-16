import { hasCompleteLocalIdentity } from "../users/identity.js";
export function getIdentityGateState({
  hasSession,
  isProfileLoading,
  profileErrorMessage,
  profileIsCurrentRoute,
  user,
}) {
  const hasIdentity = hasCompleteLocalIdentity(user);
  const canEvaluateIdentity = hasSession && !isProfileLoading && !profileErrorMessage;
  return {
    shouldRedirectToProfile: canEvaluateIdentity && !hasIdentity && !profileIsCurrentRoute,
    shouldShowLoading:
      hasSession &&
      (isProfileLoading || !hasIdentity) &&
      !profileIsCurrentRoute &&
      !profileErrorMessage,
  };
}
