import assert from "node:assert/strict";
import { after, afterEach, before, beforeEach, test } from "node:test";
import { chromium } from "playwright";
import { startAppServer } from "../src/app.js";

const PROJECT_PATH = "C:/Work & Tests/" + "a-very-long-project-parent/".repeat(6) + "alpha";
const ENDPOINT = "https://example.invalid/" + "service-path/".repeat(8) + "?status=ready&name=api";

let app, browser, page;
before(async () => {
  app = await startAppServer({ projects: [], probe: async () => ({ state: "supported", lifecycle: true }), dockerCheck: async () => true, claudeDesktopApp: () => null });
  browser = await chromium.launch();
});
after(async () => {
  await browser?.close();
  if (app) await new Promise((resolve) => app.server.close(resolve));
});
beforeEach(async () => {
  page = await browser.newPage();
  await page.route("**/api/state", (route) => route.fulfill({ json: { collapsed: [], pins: { resources: ["a/api"] } } }));
  await page.route("**/api/projects?*", (route) => route.fulfill({ json: { projects: [
    { id: "a", name: "Alpha", path: PROJECT_PATH, resources: [{ name: "api", type: "backend", status: "ready", url: ENDPOINT }], stacks: [] },
  ] } }));
});
afterEach(async () => page?.close());

test("the tab title follows the overview, project and new project form", async () => {
  await page.goto(app.url);
  assert.equal(await page.title(), "FliskOS");

  await page.locator(".project-open:visible").first().click();
  await page.locator(".detail-title").waitFor();
  assert.equal(await page.title(), "Alpha · FliskOS");

  await page.locator("#new-project-nav").click();
  const dialog = page.getByRole("dialog", { name: "New project", exact: true });
  await dialog.waitFor();
  assert.equal(await page.title(), "New project · FliskOS");
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await page.waitForFunction(() => document.title === "Alpha · FliskOS");

  await page.locator("#overview-nav").click();
  assert.equal(await page.title(), "FliskOS");
});

// Below 641px the header is a column, so the title block must not keep the 320px flex-basis it has in the row layout.
for (const width of [390, 600, 640]) {
  test(`project header has no blank gap at ${width}px`, async () => {
    await page.setViewportSize({ width, height: 844 });
    await page.goto(app.url);
    await page.locator(".project-open:visible").first().click();
    await page.locator(".detail-title").waitFor();
    const { titleHeight, contentHeight, gap } = await page.evaluate(() => {
      const title = document.querySelector(".detail-title");
      const path = title.querySelector(".detail-path").getBoundingClientRect();
      const actions = document.querySelector(".detail-actions").getBoundingClientRect();
      return { titleHeight: title.getBoundingClientRect().height, contentHeight: path.bottom - title.getBoundingClientRect().top, gap: actions.top - path.bottom };
    });
    assert.ok(titleHeight <= contentHeight + 1, `title block is ${titleHeight}px tall for ${contentHeight}px of content`);
    assert.ok(gap < 40, `${gap}px between the path and the action buttons`);
  });
}

test("truncated project paths and endpoint URLs show the full value in a tooltip", async () => {
  await page.setViewportSize({ width: 1280, height: 844 });
  await page.goto(app.url);
  const row = page.locator(".project-open:visible").first();
  const path = row.locator(".row-title small");
  await path.waitFor();
  assert.ok(await path.evaluate((node) => node.scrollWidth > node.clientWidth));
  const pathTitle = await path.getAttribute("title");
  const pinnedTitle = await page.locator(".pinned-row").getByRole("link", { name: ENDPOINT }).getAttribute("title");
  await row.click();
  const endpoint = page.getByRole("link", { name: ENDPOINT, exact: true });
  await endpoint.waitFor();
  assert.ok(await endpoint.evaluate((node) => node.scrollWidth > node.clientWidth));
  assert.deepEqual([pathTitle, pinnedTitle, await endpoint.getAttribute("title")], [PROJECT_PATH, ENDPOINT, ENDPOINT]);
  assert.equal(await endpoint.getAttribute("href"), ENDPOINT);
});
