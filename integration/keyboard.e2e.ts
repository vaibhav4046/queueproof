/**
 * What axe does not check: the keyboard and the mouse pointer.
 * 1. Tab through each app screen: the focused control shows a change, and it is not
 *    hidden under a fixed bar (WCAG 2.4.7 and 2.4.11).
 * 2. Point at each button and link: the text keeps 4.5:1 on the hover colour.
 * 3. Do one job with the keyboard only.
 * Providers and data are SIMULATED. Needs `pnpm build` and Google Chrome.
 */
import AxeBuilder from "@axe-core/playwright";
import { chromium, type Browser, type Locator, type Page } from "playwright-core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { VIEWPORTS } from "./check";
import { startStack } from "./stack.mjs";

type Stack = Awaited<ReturnType<typeof startStack>>;
let stack: Stack;
let browser: Browser;
const ROUTES = ["/", "/queue", "/approvals", "/evidence", "/developer", "/replay", "/benchmarks"];
const MAX_STOPS = 120;

async function signedInPage(viewport: { width: number; height: number }) {
  const context = await browser.newContext({ viewport, reducedMotion: "reduce" });
  const page = await context.newPage();
  page.setDefaultTimeout(20_000);
  await page.goto(`${stack.origin}/owner`, { waitUntil: "networkidle" });
  await page.getByLabel("Owner key").fill(stack.accessToken);
  await page.locator("button[type=submit]").click();
  await page.waitForURL("**/evidence");
  return { context, page };
}

async function open(page: Page, path: string) {
  await page.goto(`${stack.origin}${path}`, { waitUntil: "networkidle" });
  // A transition would hide the change that the check looks for.
  await page.addStyleTag({ content: "*, *::before, *::after { transition: none !important; animation: none !important; }" });
}

/** Look at the focused control. Returns null when the focus left the page. */
const inspectFocus = (page: Page) => page.evaluate(() => {
  const element = document.activeElement as HTMLElement | null;
  if (!element || element === document.body) return null;
  if (element.dataset.qpSeen) return { done: true as const };
  element.dataset.qpSeen = "1";
  // The control, the box around it, and its first child: a chart point draws its ring there.
  const look = () => [element, element.parentElement!, element.firstElementChild ?? element].map((node) => {
    const style = getComputedStyle(node);
    return [style.outlineStyle === "none" ? "" : `${style.outlineWidth} ${style.outlineColor}`, style.boxShadow, style.stroke,
      style.borderColor, style.backgroundColor, style.color, style.textDecorationLine, style.transform, style.opacity].join("|");
  }).join("#");
  const name = `${element.tagName.toLowerCase()}.${element.getAttribute("class") ?? ""} "${(element.getAttribute("aria-label") ?? element.textContent ?? "").trim().slice(0, 30)}"`;
  const box = element.getBoundingClientRect();
  const points = [[box.left + box.width / 2, box.top + box.height / 2], [box.left + 3, box.top + 3], [box.right - 3, box.bottom - 3]];
  const covered = box.width > 0 && points.every(([x, y]) => {
    const top = document.elementFromPoint(x!, y!);
    return !top || (top !== element && !element.contains(top) && !top.contains(element) && !top.closest("label")?.contains(element));
  });
  const focused = look();
  element.blur();
  const resting = look();
  element.focus({ preventScroll: true });
  return { done: false as const, name, visible: focused !== resting, covered };
});

/** Press Tab until the control has the focus. A control that Tab cannot reach fails. */
async function tabTo(page: Page, control: Locator) {
  await control.waitFor();
  for (let step = 0; step < MAX_STOPS * 2; step += 1) {
    if (await control.evaluate((element) => element === document.activeElement)) return;
    await page.keyboard.press("Tab");
  }
  throw new Error(`Tab does not reach ${control}`);
}

describe("keyboard and pointer", () => {
  beforeAll(async () => {
    stack = await startStack({ port: 3123, fakePort: 3196 });
    await stack.signIn();
    await stack.connectSources();
    for (const index of [0, 1, 2, 3]) await stack.buildQueue(index);
    stack.backdateBuilds();
    browser = await chromium.launch({ channel: "chrome" });
  });
  afterAll(async () => {
    await browser?.close();
    await stack?.stop();
  });

  it("shows where the focus is, on every app screen", async () => {
    const problems: string[] = [];
    let stops = 0;
    for (const viewport of VIEWPORTS) {
      const { context, page } = await signedInPage(viewport);
      for (const route of ROUTES) {
        await open(page, route);
        for (let step = 0; step < MAX_STOPS; step += 1) {
          await page.keyboard.press("Tab");
          const stop = await inspectFocus(page);
          if (!stop) continue;
          if (stop.done) break;
          stops += 1;
          if (!stop.visible) problems.push(`${route} @${viewport.width}: no visible focus on ${stop.name}`);
          if (stop.covered) problems.push(`${route} @${viewport.width}: focus hidden under another element: ${stop.name}`);
        }
      }
      await context.close();
    }
    console.log(`KEYBOARD ${stops} focus stops checked`);
    expect(stops).toBeGreaterThan(100);
    expect(problems).toEqual([]);
  });

  // The browser does not scroll to a control that it counts as visible. A control behind
  // the fixed bar of the phone layout counted as visible, in some scroll positions only.
  // So put each control there on purpose, then reach it with Tab.
  it("moves a control out from behind the bottom bar", async () => {
    const problems: string[] = [];
    let tried = 0;
    const { context, page } = await signedInPage(VIEWPORTS[1]!);
    for (const route of ROUTES) {
      await open(page, route);
      const controls = page.locator("main :is(button, a[href], input, select, summary):visible:enabled");
      for (let index = 1; index < await controls.count(); index += 1) {
        const ready = await controls.nth(index).evaluate((element, previous) => {
          const bar = document.querySelector(".mobile-dock")!.getBoundingClientRect();
          const box = element.getBoundingClientRect();
          // Scroll so that the middle of the control is in the middle of the bar.
          window.scrollBy(0, box.top + box.height / 2 - (bar.top + bar.height / 2));
          const now = element.getBoundingClientRect();
          if (now.top < bar.top - 4 || !previous) return false;
          (previous as HTMLElement).focus({ preventScroll: true });
          return document.activeElement === previous;
        }, await controls.nth(index - 1).elementHandle());
        if (!ready) continue;
        await page.keyboard.press("Tab");
        const hidden = await controls.nth(index).evaluate((element) => {
          if (element !== document.activeElement) return null;
          const box = element.getBoundingClientRect();
          const bar = document.querySelector(".mobile-dock")!.getBoundingClientRect();
          return box.top + box.height / 2 > bar.top;
        });
        if (hidden === null) continue;
        tried += 1;
        if (hidden) problems.push(`${route}: control ${index} stays behind the bar`);
      }
    }
    await context.close();
    console.log(`KEYBOARD ${tried} controls placed behind the bar and reached with Tab`);
    expect(problems).toEqual([]);
    // Zero tries would prove nothing. A control near the end of a short page cannot be moved there.
    expect(tried).toBeGreaterThan(5);
  }, 180_000);

  it("keeps text readable under the pointer", async () => {
    const problems: string[] = [];
    let hovered = 0;
    const { context, page } = await signedInPage(VIEWPORTS[0]!);
    for (const route of ROUTES) {
      await open(page, route);
      const controls = page.locator("main :is(button, a, summary):visible, aside :is(button, a, summary):visible");
      for (let index = 0; index < Math.min(await controls.count(), 60); index += 1) {
        const control = controls.nth(index);
        if (await control.isDisabled() || !(await control.innerText()).trim()) continue;
        await control.evaluate((element) => element.setAttribute("data-qp-hover", ""));
        await control.hover();
        const { violations } = await new AxeBuilder({ page }).include("[data-qp-hover]").withRules(["color-contrast"]).analyze();
        for (const node of violations.flatMap((violation) => violation.nodes)) {
          problems.push(`${route}: under the pointer ${node.target.join(" ")} ${node.any[0]?.message ?? ""}`);
        }
        await control.evaluate((element) => element.removeAttribute("data-qp-hover"));
        hovered += 1;
      }
    }
    await context.close();
    console.log(`POINTER ${hovered} controls checked`);
    expect(hovered).toBeGreaterThan(50);
    expect(problems).toEqual([]);
  }, 240_000);

  it("lets a person read a task, mark it done and get the brief with the keyboard only", async () => {
    const { context, page } = await signedInPage(VIEWPORTS[0]!);
    await open(page, "/queue");

    const first = page.locator("button.hero-packet");
    await tabTo(page, first);
    await page.keyboard.press("Enter");
    const dialog = page.getByRole("dialog");
    await dialog.waitFor();
    await expect.poll(() => page.evaluate(() => Boolean(document.activeElement?.closest("[role=dialog]")))).toBe(true);
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "detached" });
    expect(await first.evaluate((element) => element === document.activeElement), "focus returns to the task").toBe(true);

    const mark = page.getByRole("button", { name: /^Mark done:/ }).last();
    await tabTo(page, mark);
    await page.keyboard.press("Space");
    await page.getByRole("button", { name: /^Reopen:/ }).waitFor();

    await tabTo(page, page.getByRole("button", { name: "Show the brief" }));
    await page.keyboard.press("Enter");
    await page.getByRole("heading", { name: "Do first" }).waitFor();

    await page.keyboard.press("Control+k");
    await page.getByRole("dialog", { name: "Navigate QueueProof" }).waitFor();
    await page.keyboard.type("Sources");
    await tabTo(page, page.getByRole("dialog").getByRole("button", { name: "Sources" }));
    await page.keyboard.press("Enter");
    await page.waitForURL("**/evidence");
    await context.close();
  });
});
