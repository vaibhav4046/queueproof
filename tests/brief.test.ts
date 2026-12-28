import { describe, expect, it } from "vitest";
import { briefMarkdown, composeBrief, type BriefInput, type BriefTask } from "../lib/brief";

const task = (title: string, patch: Partial<BriefTask> = {}): BriefTask => ({
  title, score: 70, confidence: 75, owner: null, deadline: null, nextStep: "Read the proof.",
  componentScores: { urgencyDeadline: 20, recency: 5, dependencyBlocking: 0 }, penalties: { missingOwner: 6 },
  evidence: [{ provider: "slack", title, excerpt: "We will fix it today.", recordedAt: "2026-01-15T09:00:00Z", url: "https://example.invalid/a" }],
  done: false, reopened: false, ...patch,
});
const input = (patch: Partial<BriefInput> = {}): BriefInput => ({
  builtAt: "2026-01-16T09:00:00Z", previousBuiltAt: "2026-01-15T09:00:00Z",
  tasks: [task("A"), task("B"), task("C"), task("D"), task("E", { done: true })],
  changes: { added: [{ title: "B", score: 70 }], moved: [{ title: "A", from: 60, to: 70 }], removed: [{ title: "Z", score: 40 }] },
  waiting: [{ title: "Create an issue", risk: "medium" }], unansweredSources: ["github"], quietSources: ["slack"], simulated: true, ...patch,
});
const section = (brief: ReturnType<typeof composeBrief>, id: string) => brief.sections.find((entry) => entry.id === id)!;

describe("daily brief", () => {
  it("puts three open tasks first, and says why from the stored score parts", () => {
    const brief = composeBrief(input());
    expect(section(brief, "first").items.map((entry) => entry.heading)).toEqual([
      "1. A (score 70 of 100)", "2. B (score 70 of 100)", "3. C (score 70 of 100)",
    ]);
    expect(section(brief, "first").items[0]!.lines[0]).toBe("Why: urgent or has a deadline +20, recent +5, missing owner -6.");
    expect(section(brief, "then").items).toHaveLength(1);
    expect(section(brief, "done").items.map((entry) => entry.heading)).toEqual(["E"]);
  });

  it("names the changes, the missing source and the missing fields, and does not call a gone task done", () => {
    const brief = composeBrief(input());
    expect(section(brief, "changed").items.map((entry) => entry.heading)).toEqual(["New: B", "Up: A", "Gone: Z"]);
    expect(section(brief, "changed").items[2]!.lines[0]).toContain("does not show that the work is done");
    expect(brief.warnings).toEqual([
      "github did not answer in this build. Tasks from github can be missing.",
      "slack returned no records in this build, but did before. Check the source: tasks can be missing.",
    ]);
    expect(section(brief, "missing").items).toEqual([{ heading: "No owner and no deadline in the source", lines: ["A", "B", "C", "D"], links: [] }]);
  });

  it("claims no change and no task when there is no earlier build or no build", () => {
    expect(section(composeBrief(input({ previousBuiltAt: null })), "changed")).toMatchObject({ items: [], empty: "There is no earlier build." });
    const empty = composeBrief(input({ builtAt: null, previousBuiltAt: null, tasks: [], waiting: [], unansweredSources: [], quietSources: [] }));
    expect(empty.summary).toEqual(["No queue has been built yet. Build your day first."]);
  });

  it("gives the same text for the same input", () => {
    expect(briefMarkdown(composeBrief(input()))).toBe(briefMarkdown(composeBrief(input())));
  });

  it("turns images, links and HTML from a source into plain text", () => {
    const hostile = "![x](https://evil.invalid/p?d=1) <img src=x> [click](javascript:alert(1))\n# heading";
    const markdown = briefMarkdown(composeBrief(input({
      tasks: [task(hostile, { evidence: [{ provider: "slack", title: hostile, excerpt: hostile, recordedAt: null, url: "javascript:alert(1)" }] })],
    })));
    expect(markdown).not.toMatch(/(?<!\\)!\[/);
    expect(markdown).not.toMatch(/(?<!\\)<img/);
    expect(markdown).not.toMatch(/(?<!\\)\]\(javascript:/);
    expect(markdown).not.toMatch(/^# heading/m);
  });
});
