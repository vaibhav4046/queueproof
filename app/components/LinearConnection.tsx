"use client";

import { useCallback, useEffect, useState } from "react";
import { dateLabel } from "../date-label";
import styles from "./queue-insights.module.css";

type Status = {
  configured: boolean;
  status: "not_connected" | "connected" | "reauthorize_required";
  scope: string | null;
  asOf: string | null;
};

const RETURN_MESSAGES: Record<string, string> = {
  connected: "Linear is connected.",
  denied: "You did not give access. Nothing changed.",
  failed: "Linear did not confirm the connection. Try again.",
};

export default function LinearConnection() {
  const [status, setStatus] = useState<Status | null>(null);
  const [message, setMessage] = useState("");

  const load = useCallback(async () => {
    const response = await fetch("/api/integrations/linear", { cache: "no-store" });
    const body = await response.json().catch(() => ({})) as Status & { error?: string };
    if (!response.ok) throw new Error(body.error ?? "The Linear connection did not load.");
    setStatus(body);
  }, []);

  useEffect(() => {
    void (async () => {
      try {
        const outcome = new URLSearchParams(window.location.search).get("linear");
        await load();
        if (outcome) setMessage(RETURN_MESSAGES[outcome] ?? "");
      } catch (reason) {
        setMessage(reason instanceof Error ? reason.message : "The Linear connection did not load.");
      }
    })();
  }, [load]);

  async function disconnect() {
    const response = await fetch("/api/integrations/linear", { method: "DELETE" });
    const body = await response.json().catch(() => ({})) as { revoked?: boolean; error?: string };
    setMessage(!response.ok
      ? body.error ?? "Disconnect failed."
      : body.revoked
        ? "Disconnected. Linear revoked the token."
        : "Disconnected here. Linear did not confirm the revocation, so remove the app in Linear settings.");
    await load().catch(() => {});
  }

  return (
    <section className={styles.panel} aria-labelledby="linear-connection-title">
      <div className={styles.head}><h2 id="linear-connection-title">Linear connection</h2></div>
      <p className={styles.note} role="status">{message}</p>
      {!status ? null : !status.configured ? (
        <p className={styles.note}>Linear OAuth is not configured on this deployment.</p>
      ) : status.status === "connected" ? (
        <>
          <p className={styles.note}>
            Connected. Approved changes are created with this account. Access: {status.scope}. As of {dateLabel(status.asOf)} UTC.
          </p>
          <button type="button" className={styles.button} onClick={() => void disconnect()}>Disconnect Linear</button>
        </>
      ) : (
        <>
          <p className={styles.note}>
            {status.status === "reauthorize_required"
              ? "Linear no longer accepts the stored token. Connect again."
              : "Connect your Linear account. QueueProof asks to read and to create issues. It creates an issue only after you approve it."}
          </p>
          {/* A full navigation: the server answers with a redirect to Linear. */}
          <a className={styles.button} href="/api/integrations/linear/start">Connect Linear</a>
        </>
      )}
    </section>
  );
}
