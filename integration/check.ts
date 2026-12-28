/**
 * The checks that every screen state must pass. They are shared by the sweeps.
 * axe does not see three faults that matter here, so they are checked directly:
 * sideways scroll (WCAG 1.4.10), text under 11 px (also inside a scaled SVG), and text
 * that is cut off with an ellipsis.
 */
import AxeBuilder from "@axe-core/playwright";
import type { Page } from "playwright-core";

export const VIEWPORTS = [{ width: 1280, height: 900 }, { width: 320, height: 700 }];

/** How many states were checked, for each width. One counter for each test file. */
export const checked: Record<number, number> = {};

export function summary(file: string): string {
  const widths = Object.entries(checked).map(([width, count]) => `${count} at ${width} px`).join(", ");
  return `SWEEP ${file}: ${widths} screen states checked`;
}

export async function check(page: Page, screen: string): Promise<string[]> {
  const width = page.viewportSize()!.width;
  const name = `${screen} @${width}`;
  // A colour that is still changing gives a wrong contrast, and only sometimes. Even a
  // 0.01 ms transition keeps the old value until the next frame. Spinners never end.
  await page.evaluate(() => Promise.all(document.getAnimations()
    .filter((animation) => animation.effect?.getComputedTiming().iterations !== Infinity)
    .map((animation) => animation.finished.catch(() => {}))));
  checked[width] = (checked[width] ?? 0) + 1;
  if (process.env.QP_SWEEP_SHOTS) {
    const file = name.replace(/[^\w@-]+/g, "_");
    await page.screenshot({ path: `${process.env.QP_SWEEP_SHOTS}/${file}.png`, fullPage: true, animations: "disabled", timeout: 90_000 });
  }
  const { violations } = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"])
    .analyze();
  const problems = violations.map((violation) => `${name}: ${violation.id} (${violation.impact}) ${violation.nodes.length}x `
    + violation.nodes.slice(0, 3).map((node) => `[${node.target.join(" ")}] ${(node.any[0] ?? node.none[0] ?? node.all[0])?.message ?? ""}`).join(" | "));
  const overflow = await page.evaluate(() => {
    const limit = document.documentElement.clientWidth;
    if (document.documentElement.scrollWidth <= limit + 1) {
      // A hidden overflow on the root can still cut content off.
      const cut = [...document.querySelectorAll("body a, body button, body input, body h1, body h2, body p")]
        .filter((element) => {
          const box = element.getBoundingClientRect();
          if (!box.width || box.right <= limit + 1) return false;
          for (let parent = element.parentElement; parent && parent !== document.body; parent = parent.parentElement)
            if (/(auto|scroll)/.test(getComputedStyle(parent).overflowX)) return false;
          return getComputedStyle(element).visibility !== "hidden";
        });
      return cut.slice(0, 3).map((element) => `${element.tagName}.${element.className} "${element.textContent?.slice(0, 30)}"`);
    }
    return [`page is ${document.documentElement.scrollWidth}px wide`];
  });
  if (overflow.length) problems.push(`${name}: reflow ${overflow.join(" | ")}`);
  const unreadable = await page.evaluate(() => {
    const tiny: string[] = [];
    const clipped: string[] = [];
    for (const element of document.querySelectorAll<HTMLElement | SVGElement>("body *")) {
      if (![...element.childNodes].some((node) => node.nodeType === 3 && node.textContent!.trim())) continue;
      const style = getComputedStyle(element);
      if (!element.getClientRects().length || style.visibility === "hidden") continue;
      const label = `${element.tagName}.${element.getAttribute("class") ?? ""} "${element.textContent!.trim().slice(0, 24)}"`;
      // A size of 0 hides a text label behind an icon. The accessible name stays.
      let size = parseFloat(style.fontSize);
      // Text in an SVG with a viewBox is drawn smaller or larger than its CSS size.
      if (element instanceof SVGGraphicsElement) size *= element.getScreenCTM()?.a ?? 1;
      if (size > 0 && size < 10.9) tiny.push(`${label} ${size.toFixed(1)}px`);
      if (!(element instanceof HTMLElement)) continue;
      const cutAcross = style.textOverflow === "ellipsis" && element.scrollWidth > element.clientWidth + 1;
      const cutDown = style.webkitLineClamp !== "none" && element.scrollHeight > element.clientHeight + 1;
      // A title attribute gives the full text. The account button opens to the full name.
      if ((cutAcross || cutDown) && !element.closest("[title], .account-menu > summary")) clipped.push(label);
    }
    return { tiny, clipped };
  });
  if (unreadable.tiny.length) problems.push(`${name}: tiny-text ${unreadable.tiny.length}x ${unreadable.tiny.slice(0, 3).join(" | ")}`);
  if (unreadable.clipped.length) problems.push(`${name}: cut-off-text ${unreadable.clipped.length}x ${unreadable.clipped.slice(0, 4).join(" | ")}`);
  return problems;
}
