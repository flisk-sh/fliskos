import assert from "node:assert/strict";
import { after, afterEach, before, beforeEach, test } from "node:test";
import { chromium } from "playwright";
import { startAppServer } from "../src/app.js";

const projects = [
  { id: "detached", name: "Detached app", root: "/fixtures/detached" },
  { id: "tilt", name: "Tilt app", root: "/fixtures/tilt" },
  { id: "stopped", name: "Stopped app", root: "/fixtures/stopped" },
  { id: "finished", name: "Completed job", root: "/fixtures/finished" },
];
const service = (name, status, statusReason) => ({ name, type: "backend", status, statusReason });
const reports = {
  detached: { resources: [service("detached-api", "ready")] },
  tilt: { resources: [service("tilt-api", "ready")], tilt: { resources: { items: [{ metadata: { name: "tilt-api" } }] } } },
  stopped: { resources: [service("stopped-api", "stopped")] },
  finished: { resources: [service("prepare", "ready", "finished")] },
};
const respond = (data) => ({ status: 0, stdout: JSON.stringify({ data }), stderr: "" });

let app, browser, page, observeDown;

before(async () => {
  app = await startAppServer({
    projects,
    probe: async () => ({ state: "supported", lifecycle: true }),
    dockerCheck: async () => true,
    claudeDesktopApp: () => null,
    fetchImpl: async () => new Response(null, { status: 503 }),
    runCommand: async (project, args) => {
      if (args[0] === "down") observeDown?.({ project: project.id, args });
      return respond(args[0] === "status" ? reports[project.id] : { services: [], checks: [] });
    },
  });
  browser = await chromium.launch();
});

after(async () => {
  await browser?.close();
  if (app) await new Promise((resolve) => app.server.close(resolve));
});

beforeEach(async () => {
  page = await browser.newPage();
  const origin = new URL(app.url).origin;
  await page.route("**/*", (route) => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
  await page.goto(app.url);
  await page.locator(".project-row .status-label").first().waitFor();
  await page.getByText("Checking…", { exact: true }).first().waitFor({ state: "hidden" });
});

afterEach(async () => page?.close());

const row = (name) => page.locator(".project-row").filter({ hasText: name });
const action = (row, name) => row.locator(`[data-action="${name}"]`);

test("the overview counts a ready resource without Tilt as a running project", async () => {
  const detached = row("Detached app");
  const tilt = row("Tilt app");
  const stopped = row("Stopped app");
  const finished = row("Completed job");

  assert.deepEqual({
    detached: await detached.locator(".status-label").innerText(),
    detachedCanStart: await action(detached, "start").isEnabled(),
    detachedCanStop: await action(detached, "stop").isEnabled(),
    tilt: await tilt.locator(".status-label").innerText(),
    stopped: await stopped.locator(".status-label").innerText(),
    stoppedCanStop: await action(stopped, "stop").isEnabled(),
    finished: await finished.locator(".status-label").innerText(),
    summary: await page.getByText("2 of 4 projects", { exact: true }).count(),
  }, {
    detached: "Running · Tilt off",
    detachedCanStart: true,
    detachedCanStop: true,
    tilt: "Running",
    stopped: "Stopped",
    stoppedCanStop: false,
    finished: "Stopped",
    summary: 1,
  });
});

test("a project with ready resources and no Tilt can be stopped from its detail view", { timeout: 10_000 }, async () => {
  await row("Detached app").locator(".project-open").click();
  await page.locator(".detail-title").waitFor();
  assert.deepEqual({
    project: await page.locator(".detail-meta .status-label").innerText(),
    resource: await page.locator(".resource-row .status-label").innerText(),
    canStop: await action(page.locator(".detail-actions"), "stop").isEnabled(),
  }, { project: "Running · Tilt off", resource: "Ready", canStop: true });

  const down = Promise.withResolvers();
  observeDown = down.resolve;
  let question;
  page.once("dialog", async (dialog) => {
    question = dialog.message();
    await dialog.accept();
  });
  const posted = page.waitForResponse((response) =>
    new URL(response.url()).pathname === "/api/actions" && response.request().method() === "POST");
  await action(page.locator(".detail-actions"), "stop").click();
  assert.equal((await posted).status(), 202);
  assert.equal(question, "Stop every resource in Detached app?");
  assert.deepEqual(await down.promise, { project: "detached", args: ["down", "--json", "--force"] });
  observeDown = undefined;
});

test("the compact overview marks the detached project as running", async () => {
  await page.setViewportSize({ width: 390, height: 844 });
  assert.equal(await row("Detached app").locator(".project-symbol .state-dot.ready").count(), 1);
  assert.equal(await row("Stopped app").locator(".project-symbol .state-dot.ready").count(), 0);
});
