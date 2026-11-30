/**
 * Translates the result of Firebase's password reset request into the message shown on the
 * "forgot password" page. An unknown email answers like a sent link, so the form cannot be used
 * to find out which accounts exist.
 */
export type PasswordResetOutcome = {
  ok: boolean;
  message:
    | 'results.auth.resetSent'
    | 'auth.reset.errors.invalidEmail'
    | 'auth.reset.errors.tooManyRequests'
    | 'auth.reset.errors.network'
    | 'common.requestFailed';
};

const errors: Record<string, PasswordResetOutcome['message']> = {
  'auth/invalid-email': 'auth.reset.errors.invalidEmail',
  'auth/too-many-requests': 'auth.reset.errors.tooManyRequests',
  'auth/network-request-failed': 'auth.reset.errors.network',
};

/** Firebase rejects the return link when the site's domain is not in the project's authorized domains. */
const returnLinkErrors = new Set([
  'auth/unauthorized-continue-uri',
  'auth/invalid-continue-uri',
  'auth/missing-continue-uri',
]);

/**
 * Sends the reset email with a link back to the login page and, if Firebase rejects that link,
 * sends it again without it: the student still gets the email and can change the password.
 */
export async function sendResetWithFallback(
  send: (withReturnLink: boolean) => Promise<void>,
): Promise<void> {
  try {
    await send(true);
  } catch (reason) {
    const code = (reason as { code?: unknown } | null)?.code;
    if (typeof code !== 'string' || !returnLinkErrors.has(code)) throw reason;
    await send(false);
  }
}

export function passwordResetOutcome(errorCode?: string): PasswordResetOutcome {
  if (!errorCode || errorCode === 'auth/user-not-found') {
    return { ok: true, message: 'results.auth.resetSent' };
  }
  return { ok: false, message: errors[errorCode] ?? 'common.requestFailed' };
}
