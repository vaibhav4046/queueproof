import { describe, expect, it } from "vitest";
import { emailLinkErrorMessage } from "../lib/supabase/auth-errors";

describe("why the sign-in link was not sent", () => {
  // The shapes that @supabase/auth-js returns.
  const unreachable = { name: "AuthRetryableFetchError", status: 0 };
  const gateway = { name: "AuthRetryableFetchError", status: 503 };
  const server = { name: "AuthApiError", status: 500 };

  it.each([[unreachable], [gateway], [server], [undefined]])("does not blame the address when the service fails: %o", (error) => {
    for (const creating of [true, false]) {
      const message = emailLinkErrorMessage(error, creating);
      expect(message).toBe("The sign-in service did not send the link. Your email address is not the cause. Try again in a few minutes.");
    }
  });

  it("says to wait when too many links were asked for", () => {
    expect(emailLinkErrorMessage({ name: "AuthApiError", status: 429 }, false))
      .toBe("Too many sign-in links were asked for. Wait a few minutes, then try again.");
  });

  it("keeps the address advice when the service refused the request", () => {
    const refused = { name: "AuthApiError", status: 422 };
    expect(emailLinkErrorMessage(refused, true)).toBe("We could not send the secure link. Check the address and try again.");
    expect(emailLinkErrorMessage(refused, false)).toBe("We could not send the secure link. If you are new, create a workspace first.");
  });
});
