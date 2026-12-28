const CALLBACK_ERROR_MESSAGE =
  "We could not complete sign-in. No source was connected or changed. Try again, or use work email.";

/**
 * Translate only QueueProof-owned auth error codes into user-facing copy. Never reflect an
 * arbitrary provider or callback error from the query string into the page.
 */
export function queueProofAuthErrorMessage(
  raw: string | string[] | undefined,
): string {
  const code = Array.isArray(raw) ? raw[0] : raw;
  return code === "callback" ? CALLBACK_ERROR_MESSAGE : "";
}

/**
 * Why the email link was not sent. `error` is what @supabase/auth-js returned, or nothing
 * when the call threw. Advice about the address is given only when the service answered and
 * refused: a service that is down must not send a person to check their spelling.
 */
export function emailLinkErrorMessage(
  error: { name?: string; status?: number } | undefined,
  creating: boolean,
): string {
  const status = error?.status ?? 0;
  if (status === 429) return "Too many sign-in links were asked for. Wait a few minutes, then try again.";
  if (!error || error.name === "AuthRetryableFetchError" || status === 0 || status >= 500) {
    return "The sign-in service did not send the link. Your email address is not the cause. Try again in a few minutes.";
  }
  return creating
    ? "We could not send the secure link. Check the address and try again."
    : "We could not send the secure link. If you are new, create a workspace first.";
}
