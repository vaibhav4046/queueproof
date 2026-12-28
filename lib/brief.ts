/**
 * The daily brief: one long report from the stored queue. It is a pure function, so the
 * same input always gives the same text. It uses no model, and it adds no fact: each
 * line comes from a stored task, score, source record or proposal.
 */
import { dateLabel } from "../app/date-label";

export const TOP_TASKS = 3;

export type BriefTask = {
  title: string;
  score: number;
  confidence: number;
  owner: string | null;
  deadline: string | null;
  nextStep: string;
  componentScores: Record<string, number>;
  penalties: Record<string, number>;
  evidence: Array<{ provider: string; title: string; excerpt: string; recordedAt: string | null; url: string | null }>;
  done: boolean;
  reopened: boolean;
};

export type BriefInput = {
  builtAt: string | null;
  previousBuiltAt: string | null;
  tasks: BriefTask[];
  changes: {
    added: Array<{ title: string; score: number }>;
    moved: Array<{ title: string; from: number; to: number }>;
    removed: Array<{ title: string; score: number }>;
  };
  waiting: Array<{ title: string; risk: string }>;
  unansweredSources: string[];
  quietSources: string[];
  simulated: boolean;
};

export type BriefItem = { heading: string; lines: string[]; links: Array<{ label: string; url: string }> };
export type Brief = {
  builtAt: string | null;
  simulated: boolean;
  summary: string[];
  warnings: string[];
  sections: Array<{ id: string; title: string; empty: string; items: BriefItem[] }>;
};

const REASONS: Record<string, string> = {
  urgencyDeadline: "urgent or has a deadline",
  customerOperationalImpact: "affects a customer or operations",
  explicitCommitment: "someone promised it",
  dependencyBlocking: "blocks other work",
  sourceCorroboration: "how much the source can be trusted",
  recency: "recent",
};
const words = (key: string) => key.replace(/([A-Z])/g, " $1").toLowerCase();
const points = (value: number) => Math.round(value * 10) / 10;
const count = (n: number, noun: string) => `${n} ${noun}${n === 1 ? "" : "s"}`;
const item = (heading: string, lines: string[] = [], links: BriefItem["links"] = []): BriefItem => ({ heading, lines, links });
const excerpt = (value: string) => (value.length > 220 ? `${value.slice(0, 217).trimEnd()}...` : value);

function why(task: BriefTask): string {
  const up = Object.entries(task.componentScores)
    .filter(([, value]) => value > 0)
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, 3)
    .map(([key, value]) => `${REASONS[key] ?? words(key)} +${points(value)}`);
  const down = Object.entries(task.penalties)
    .filter(([, value]) => value > 0)
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([key, value]) => `${words(key)} -${points(value)}`);
  return [...up, ...down].join(", ") || "no score component is recorded";
}

function detailed(task: BriefTask, position: number): BriefItem {
  return item(
    `${position}. ${task.title} (score ${task.score} of 100)`,
    [
      `Why: ${why(task)}.`,
      `Owner: ${task.owner ?? "not stated"}. Deadline: ${task.deadline ? dateLabel(task.deadline) : "not stated"}. Confidence: ${Math.round(task.confidence)}%.`,
      `Next safe step: ${task.nextStep}`,
      ...task.evidence.map((source) =>
        `Proof from ${source.provider}, ${source.recordedAt ? dateLabel(source.recordedAt) : "time not stated"}: "${excerpt(source.excerpt)}"`),
    ],
    task.evidence.flatMap((source) => source.url && /^https?:\/\//i.test(source.url)
      ? [{ label: `${source.provider}: ${source.title}`, url: source.url }] : []),
  );
}

export function composeBrief(input: BriefInput): Brief {
  const open = input.tasks.filter((task) => !task.done);
  const done = input.tasks.filter((task) => task.done);
  const { added, moved, removed } = input.changes;
  const reopened = open.filter((task) => task.reopened);
  // One entry for each kind of gap, so that the same sentence does not repeat per task.
  const gaps = new Map<string, string[]>();
  for (const task of open) {
    const absent = [!task.owner && "owner", !task.deadline && "deadline"].filter(Boolean).join(" and no ");
    if (absent) gaps.set(absent, [...gaps.get(absent) ?? [], task.title]);
  }

  const changed = input.previousBuiltAt ? [
    ...reopened.map((task) => item(`Open again: ${task.title}`, ["New evidence arrived after you marked it done."])),
    ...added.map((task) => item(`New: ${task.title}`, [`Score ${task.score}.`])),
    ...moved.map((task) => item(`${task.to > task.from ? "Up" : "Down"}: ${task.title}`, [`Score ${task.from} to ${task.to}.`])),
    ...removed.map((task) => item(`Gone: ${task.title}`, [`Not in this build. Its last score was ${task.score}. This does not show that the work is done.`])),
  ] : [];

  return {
    builtAt: input.builtAt,
    simulated: input.simulated,
    summary: input.builtAt ? [
      `${count(open.length, "open task")}, ${done.length} marked done, ${input.waiting.length} waiting for your approval.`,
      `Queue built ${dateLabel(input.builtAt)} UTC.`,
      input.previousBuiltAt ? `Compared with the build of ${dateLabel(input.previousBuiltAt)} UTC.` : "There is no earlier build to compare with.",
    ] : ["No queue has been built yet. Build your day first."],
    warnings: [
      ...input.unansweredSources.map((source) =>
        `${source} did not answer in this build. Tasks from ${source} can be missing.`),
      ...input.quietSources.map((source) =>
        `${source} returned no records in this build, but did before. Check the source: tasks can be missing.`),
    ],
    sections: [
      { id: "first", title: "Do first", empty: "No open task.", items: open.slice(0, TOP_TASKS).map((task, index) => detailed(task, index + 1)) },
      { id: "then", title: "Then", empty: "Nothing else is open.",
        items: open.slice(TOP_TASKS).map((task, index) => item(`${index + TOP_TASKS + 1}. ${task.title} (score ${task.score})`)) },
      { id: "changed", title: "Changed since the last build",
        empty: input.previousBuiltAt ? "No change." : "There is no earlier build.", items: changed },
      { id: "missing", title: "Missing information", empty: "Each open task has an owner and a deadline.",
        items: [...gaps].map(([absent, titles]) => item(`No ${absent} in the source`, titles)) },
      { id: "waiting", title: "Waiting for your approval", empty: "Nothing is waiting.",
        items: input.waiting.map((proposal) => item(proposal.title, [`Risk: ${proposal.risk}. Nothing is sent until you approve it.`])) },
      { id: "done", title: "Marked done", empty: "Nothing is marked done.", items: done.map((task) => item(task.title)) },
    ],
  };
}

/**
 * Titles and excerpts come from other people. Put each on one line, and escape the
 * characters that make links, images and HTML. An image would call a remote server when
 * the file is opened.
 */
export const escapeMarkdown = (value: string) => value.replace(/\s+/g, " ").trim().replace(/[\\`*_[\]<>#|~]/g, "\\$&");
const linkTarget = (url: string) => url.replace(/[\s()<>]/g, (c) => `%${c.charCodeAt(0).toString(16).padStart(2, "0")}`);

export function briefMarkdown(brief: Brief): string {
  const lines = ["# QueueProof daily brief", ""];
  if (brief.simulated) lines.push("**SIMULATED DATA.**", "");
  lines.push(...brief.summary.map(escapeMarkdown), "");
  for (const warning of brief.warnings) lines.push(`> Warning: ${escapeMarkdown(warning)}`, "");
  for (const section of brief.sections) {
    lines.push(`## ${section.title}`, "");
    if (!section.items.length) lines.push(section.empty, "");
    for (const entry of section.items) {
      lines.push(`### ${escapeMarkdown(entry.heading)}`, "");
      lines.push(...entry.lines.map((line) => `- ${escapeMarkdown(line)}`));
      lines.push(...entry.links.map((link) => `- [${escapeMarkdown(link.label)}](${linkTarget(link.url)})`));
      if (entry.lines.length || entry.links.length) lines.push("");
    }
  }
  return `${lines.join("\n").trimEnd()}\n`;
}
