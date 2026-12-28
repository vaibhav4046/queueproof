"use client";

import { useCallback, useEffect, useState } from "react";
import type { HistoryPoint, QueueHistory } from "../../lib/server/queue-history";
import { dateLabel } from "../date-label";
import styles from "./queue-insights.module.css";

// Fixed order, checked for colour-vision separation and 3:1 contrast on #0b0907.
const COLOURS = ["#338ced", "#e76624", "#00a888", "#d28e05", "#e24d8b"];
const HEIGHT = 240;
const LEFT = 32;
const RIGHT = 12;
const TOP = 12;
const BOTTOM = 26;

const sourceText = (point: HistoryPoint) =>
  `${point.source.provider}: ${point.source.title}${point.evidenceCount > 1 ? ` (+${point.evidenceCount - 1} more)` : ""}`;

export default function QueueHistoryChart({ builtAt }: { builtAt: string | null }) {
  const [history, setHistory] = useState<QueueHistory | null>(null);
  const [error, setError] = useState("");
  const [active, setActive] = useState<{ title: string; point: HistoryPoint } | null>(null);
  const [width, setWidth] = useState(720);
  // One SVG unit is one CSS pixel. A fixed viewBox shrank the axis text to 4 px and
  // the point targets to 8 px on a narrow screen.
  const measure = useCallback((node: SVGSVGElement | null) => {
    if (!node) return;
    const observer = new ResizeObserver(([entry]) => { if (entry) setWidth(Math.max(200, Math.round(entry.contentRect.width))); });
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    let current = true;
    void fetch("/api/queue/history", { cache: "no-store" })
      .then(async (response) => {
        const body = await response.json().catch(() => ({})) as QueueHistory & { error?: string };
        if (!response.ok) throw new Error(body.error ?? "Priority history did not load.");
        if (current) { setHistory(body); setError(""); }
      })
      .catch((reason: Error) => { if (current) setError(reason.message); });
    return () => { current = false; };
  }, [builtAt]);

  if (error) return <section className={styles.panel}><p className={styles.note} role="alert">{error}</p></section>;
  if (!history?.series.length) return null;

  const first = Date.parse(history.builds[0]!);
  const span = Date.parse(history.builds.at(-1)!) - first;
  const x = (asOf: string) => LEFT + (span ? (Date.parse(asOf) - first) / span : 0.5) * (width - LEFT - RIGHT);
  const y = (score: number) => TOP + (1 - score / 100) * (HEIGHT - TOP - BOTTOM);
  const show = (title: string, point: HistoryPoint) => () => setActive({ title, point });
  // The two ends of a narrow axis have no room for the time. Each point still shows it.
  const axisLabel = (asOf: string) => width < 420 ? dateLabel(asOf).split(",")[0] : dateLabel(asOf);

  return (
    <section className={styles.panel} aria-labelledby="priority-history-title">
      <div className={styles.head}>
        <h2 id="priority-history-title">Priority score over queue builds</h2>
        {history.simulated && <span className={styles.simulated}>Simulated data</span>}
      </div>
      <p className={styles.note}>
        The {history.series.length} highest tasks, {history.builds.length} build{history.builds.length === 1 ? "" : "s"}.
        Scores are 0 to 100. Times are UTC. Select a point to see its source.
      </p>
      <svg className={styles.chart} ref={measure} viewBox={`0 0 ${width} ${HEIGHT}`} role="group" aria-label="Line chart of priority score for each task">
        {[0, 25, 50, 75, 100].map((tick) => (
          <g key={tick}>
            <line className={styles.grid} x1={LEFT} x2={width - RIGHT} y1={y(tick)} y2={y(tick)} />
            <text x={LEFT - 6} y={y(tick) + 4} textAnchor="end">{tick}</text>
          </g>
        ))}
        <text x={LEFT} y={HEIGHT - 6}>{axisLabel(history.builds[0]!)}</text>
        {span > 0 && <text x={width - RIGHT} y={HEIGHT - 6} textAnchor="end">{axisLabel(history.builds.at(-1)!)}</text>}
        {history.series.map((line, index) => (
          <g key={line.id}>
            <polyline fill="none" stroke={COLOURS[index]} strokeWidth={2}
              points={line.points.map((point) => `${x(point.asOf)},${y(point.score)}`).join(" ")} />
            {line.points.map((point) => (
              <g key={point.asOf} className={styles.point} tabIndex={0} role="button"
                aria-label={`${line.title}: score ${point.score}, as of ${dateLabel(point.asOf)} UTC, source ${sourceText(point)}`}
                onMouseEnter={show(line.title, point)} onFocus={show(line.title, point)} onClick={show(line.title, point)}>
                <circle cx={x(point.asOf)} cy={y(point.score)} r={12} fill="transparent" />
                <circle cx={x(point.asOf)} cy={y(point.score)} r={4} fill={COLOURS[index]} stroke="#0b0907" strokeWidth={2} />
              </g>
            ))}
          </g>
        ))}
      </svg>
      <ul className={styles.legend}>
        {history.series.map((line, index) => (
          <li key={line.id}><i style={{ background: COLOURS[index] }} aria-hidden="true" />{line.title}</li>
        ))}
      </ul>
      <p className={styles.readout} aria-live="polite">
        {active ? <>
          <strong>{active.point.score}</strong> · rank {active.point.rank} · {active.title}<br />
          As of {dateLabel(active.point.asOf)} UTC · source {sourceText(active.point)} · record time {dateLabel(active.point.source.recordedAt)}
        </> : "No point selected."}
      </p>
      <details>
        <summary>All numbers, with source and time</summary>
        {/* tabIndex: a keyboard user must be able to scroll this box. */}
        <div className={styles.tableScroll} tabIndex={0} role="region" aria-label="Priority score table">
          <table className={styles.table}>
            <thead>
              <tr><th scope="col">Task</th><th scope="col">Score</th><th scope="col">Rank</th><th scope="col">As of (UTC)</th><th scope="col">Source</th><th scope="col">Record time (UTC)</th></tr>
            </thead>
            <tbody>
              {history.series.flatMap((line) => line.points.map((point) => (
                <tr key={`${line.id}-${point.asOf}`}>
                  <th scope="row">{line.title}</th>
                  <td>{point.score}</td>
                  <td>{point.rank}</td>
                  <td><time dateTime={point.asOf}>{dateLabel(point.asOf)}</time></td>
                  <td>{point.source.url
                    ? <a href={point.source.url} target="_blank" rel="noreferrer">{sourceText(point)}</a>
                    : sourceText(point)}</td>
                  <td>{dateLabel(point.source.recordedAt)}</td>
                </tr>
              )))}
            </tbody>
          </table>
        </div>
      </details>
    </section>
  );
}
