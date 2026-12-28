/** A workspace with verified SIMULATED connectors, for the evaluations of the queue. */
import type { createFakeProviders } from "../integration/fakes/providers.mjs";
import { encryptSecret } from "../lib/server/crypto";
import { requireDb } from "../lib/server/runtime";
import { createId } from "../lib/server/store";

export async function simulatedWorkspace(fake: ReturnType<typeof createFakeProviders>) {
  const db = requireDb();
  const id = createId("ws");
  const user = `user:eval-${id}`;
  await db.batch([
    db.prepare("INSERT INTO users (id, email) VALUES (?, ?)").bind(user, `${id}@example.invalid`),
    db.prepare("INSERT INTO workspaces (id, slug, name) VALUES (?, ?, 'Simulated')").bind(id, id),
    db.prepare("INSERT INTO workspace_members (id, workspace_id, user_id, role) VALUES (?, ?, ?, 'owner')")
      .bind(createId("member"), id, user),
    db.prepare("INSERT INTO hydradb_accounts (id, workspace_id, encrypted_api_key, key_fingerprint) VALUES (?, ?, ?, 'sim')")
      .bind(createId("hydra"), id, await encryptSecret("simulated-key-not-real")),
    ...fake.providers().map((provider) => db.prepare(
      `INSERT INTO connectors (id, workspace_id, hydradb_connector_id, provider, name, database, state)
       VALUES (?, ?, ?, ?, ?, 'work', 'data_verified')`,
    ).bind(createId("connector"), id, `sim-${provider}`, provider, provider)),
  ]);
  return { id, user };
}
