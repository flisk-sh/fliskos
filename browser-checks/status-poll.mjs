import assert from "node:assert/strict";
import { test } from "node:test";
import { chromium } from "playwright";
import { startAppServer } from "../src/app.js";

test("the hidden dashboard stops polling project status and refreshes when visible", async () => {
  const app = await startAppServer({
    projects: [{ id: "shop", name: "Shop", root: "/projects/shop" }],
    probe: async () => ({ state: "supported", lifecycle: true, version: "1.4.79" }),
  });
  let browser;
  try {
    browser = await chromium.launch();
    const page = await browser.newPage();
    await page.clock.install();
    await page.addInitScript(() => {
      let hidden = false;
      Object.defineProperty(document, "hidden", { get: () => hidden });
      window.setDashboardHidden = (value) => {
        hidden = value;
        document.dispatchEvent(new Event("visibilitychange"));
      };
    });
    await page.route("**/api/doctor?*", (route) => route.fulfill({ json: {} }));
    await page.route("**/api/agents/board?*", (route) => route.fulfill({ json: { sessions: [] } }));
    const requests = [];
    let pending = true;
    await page.route("**/api/projects?*", (route) => {
      const query = new URL(route.request().url()).searchParams;
      requests.push(query);
      return route.fulfill({ json: { projects: [
        { id: "shop", name: "Shop", path: "/projects/shop", pending, resources: [], stacks: [], ports: [], conflicts: [] },
      ] } });
    });
    await page.goto(app.url);
    await page.waitForFunction(() => projects.length === 1 && projects[0].pending);
    await page.evaluate(() => window.setDashboardHidden(true));
    await page.clock.runFor(15_000);
    assert.equal(requests.length, 1);

    pending = false;
    const restored = page.waitForResponse((response) => new URL(response.url()).pathname === "/api/projects");
    await page.evaluate(() => window.setDashboardHidden(false));
    await restored;
    await page.waitForFunction(() => !projects[0].pending);
    assert.equal(requests.length, 2);
    const selected = page.waitForResponse((response) => new URL(response.url()).searchParams.get("selected") === "shop");
    await page.locator("#project-list [data-select-project='shop']").click();
    await selected;
  } finally {
    await browser?.close();
    await new Promise((resolve) => app.server.close(resolve));
  }
});
