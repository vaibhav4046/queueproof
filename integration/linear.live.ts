/**
 * Compare what the app sends to Linear with the REAL Linear API, without a login.
 *   pnpm check:linear        needs network access to api.linear.app, so CI does not run it
 * It uses a token that is not real, so Linear creates and changes nothing. It does not
 * prove that a signed-in request works: only a real connection can prove that.
 */
import { describe, expect, it } from "vitest";
import { createIssue, searchIssues } from "../packages/actions/src";

type Request = { query: string; variables: Record<string, Record<string, unknown>> };
type Reply = {
  error?: string;
  errors?: Array<{ extensions?: { code?: string } }>;
  data?: { __type: { inputFields: Array<{ name: string; defaultValue: string | null; type: { kind: string } }> } };
};
const FAKE = "not-a-real-token";

async function post(url: string, body: string, headers: Record<string, string>) {
  const response = await fetch(url, { method: "POST", headers, body, signal: AbortSignal.timeout(20_000) });
  return { status: response.status, body: await response.json() as Reply };
}
const graphql = (request: unknown) => post("https://api.linear.app/graphql", JSON.stringify(request),
  { "Content-Type": "application/json", Authorization: `Bearer ${FAKE}` });
const form = (url: string, values: Record<string, string>) =>
  post(url, new URLSearchParams(values).toString(), { "Content-Type": "application/x-www-form-urlencoded" });
const code = async (request: unknown) => (await graphql(request)).body.errors?.[0]?.extensions?.code;

/** Take the request that the product code builds, and send nothing. */
async function captured(call: (fetchImpl: typeof fetch) => Promise<unknown>): Promise<Request> {
  let request: Request | undefined;
  await call(async (_url, init) => {
    request = JSON.parse(String(init?.body)) as Request;
    return new Response("{}", { status: 500 });
  }).catch(() => {});
  return request!;
}
const createRequest = () => captured((fetchImpl) => createIssue({
  apiKey: FAKE, oauth: true, fetchImpl, payload: { teamId: "t", title: "t", description: "d", projectId: "p" },
}));

describe("the real Linear API, without a login", () => {
  // Linear checks the shape of a query before the login. So "not authenticated" means
  // that each field in the query exists.
  it("knows each field of both queries", async () => {
    // Control: a field that does not exist is refused for that reason, before the login.
    expect(await code({ query: "query { viewer { noSuchField } }" })).toBe("GRAPHQL_VALIDATION_FAILED");
    expect(await code(await createRequest())).toBe("AUTHENTICATION_ERROR");
    expect(await code(await captured((fetchImpl) => searchIssues({ apiKey: FAKE, term: "t", fetchImpl }))))
      .toBe("AUTHENTICATION_ERROR");
  });

  // The data in "variables" is not checked before the login. Compare it with the type.
  it("accepts the fields of the issue that the app sends", async () => {
    const reply = await graphql({ query: '{ __type(name: "IssueCreateInput") { inputFields { name defaultValue type { kind } } } }' });
    const fields = reply.body.data!.__type.inputFields;
    const sent = Object.keys((await createRequest()).variables.input!);
    expect(sent.filter((name) => !fields.some((field) => field.name === name)), "unknown fields").toEqual([]);
    expect(fields.filter((field) => field.type.kind === "NON_NULL" && field.defaultValue === null && !sent.includes(field.name))
      .map((field) => field.name), "required fields that are not sent").toEqual([]);
    console.log(`LINEAR issue fields sent and accepted: ${sent.join(", ")}`);
  });

  it("has the OAuth endpoints, and refuses a client that does not exist", async () => {
    const token = await form("https://api.linear.app/oauth/token", {
      grant_type: "authorization_code", code: "x", redirect_uri: "http://localhost:3000/api/integrations/linear/callback",
      client_id: "not-a-real-client", client_secret: "not-a-real-secret", code_verifier: "x",
    });
    expect([token.status, token.body.error]).toEqual([400, "invalid_client"]);
    const revoke = await form("https://api.linear.app/oauth/revoke", { token: FAKE, token_type_hint: "access_token" });
    expect([400, 401]).toContain(revoke.status);
  });
});
