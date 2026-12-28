"use client";

import { useState } from "react";
import { Download, LoaderCircle } from "lucide-react";
import type { Brief } from "../../lib/brief";
import styles from "./queue-insights.module.css";

/** The daily brief on the Today screen. It loads only when the person asks for it. */
export default function DailyBrief() {
  const [data, setData] = useState<{ brief: Brief; markdown: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  async function load() {
    setBusy(true); setError(""); setMessage("");
    try {
      const response = await fetch("/api/queue/brief", { cache: "no-store" });
      const body = await response.json().catch(() => ({})) as { brief: Brief; markdown: string; error?: string };
      if (!response.ok) throw new Error(body.error ?? "The daily brief did not load.");
      setData(body);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "The daily brief did not load.");
    } finally {
      setBusy(false);
    }
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(data!.markdown);
      setMessage("Copied.");
    } catch {
      setMessage("The browser did not allow a copy. Download the file instead.");
    }
  }

  return (
    <section className={styles.panel} aria-labelledby="daily-brief-title">
      <div className={styles.head}><h2 id="daily-brief-title">Daily brief</h2></div>
      <p className={styles.note}>One report: what to do first and why, what changed, and what is missing. It uses no AI model.</p>
      <div className={styles.actions}>
        <button type="button" className={styles.button} onClick={() => void load()} disabled={busy}>
          {busy && <LoaderCircle className="spin" size={14} aria-hidden="true" />}
          {busy ? "Writing the brief" : data ? "Update the brief" : "Show the brief"}
        </button>
        {data && <>
          <button type="button" className={styles.button} onClick={() => void copy()}>Copy as text</button>
          <a className={styles.button} href="/api/queue/brief?format=markdown" download><Download size={14} aria-hidden="true" /> Download</a>
        </>}
      </div>
      <p className={styles.note} role="status">{message}</p>
      {error && <p className={styles.note} role="alert">{error}</p>}
      {data && (
        <div className={styles.brief}>
          {data.brief.simulated && <p><span className={styles.simulated}>Simulated data</span></p>}
          {data.brief.summary.map((line) => <p key={line}>{line}</p>)}
          {data.brief.warnings.map((line) => <p key={line} className={styles.warning}>{line}</p>)}
          {data.brief.sections.map((section) => (
            <section key={section.id} aria-labelledby={`brief-${section.id}`}>
              <h3 id={`brief-${section.id}`}>{section.title}</h3>
              {!section.items.length ? <p>{section.empty}</p> : (
                <ul>
                  {section.items.map((entry, index) => (
                    <li key={`${entry.heading}-${index}`}>
                      <strong>{entry.heading}</strong>
                      {entry.lines.map((line, at) => <span key={at}>{line}</span>)}
                      {entry.links.map((link) => <a key={link.url} href={link.url} target="_blank" rel="noreferrer">{link.label}</a>)}
                    </li>
                  ))}
                </ul>
              )}
            </section>
          ))}
        </div>
      )}
    </section>
  );
}
