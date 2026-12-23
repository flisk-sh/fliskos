import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, afterEach, before, beforeEach, test } from "node:test";
import { chromium } from "playwright";
import { startAppServer } from "../src/app.js";

let app;
let browser;
let page;
let project;
let legacyProject;
let empty;
let scratch;

before(async () => { browser = await chromium.launch(); });

beforeEach(async () => {
  scratch = mkdtempSync(join(tmpdir(), "flisk-app-open-"));
  project = join(scratch, "demo-shop");
  empty = join(scratch, "not-a-project");
  legacyProject = join(scratch, "legacy-shop");
  mkdirSync(join(project, ".flisk"), { recursive: true });
  writeFileSync(join(project, ".flisk", "project.json"), JSON.stringify({ project: { name: "demo-shop" } }));
  mkdirSync(join(legacyProject, ".tdk"), { recursive: true });
  writeFileSync(join(legacyProject, ".tdk", "project.json"), JSON.stringify({ project: { name: "legacy-shop" } }));
  mkdirSync(empty);
  app = await startAppServer({
    projects: [],
    probe: async () => ({ state: "supported", lifecycle: true, version: "1.3.145" }),
    dockerCheck: async () => true,
    claudeDesktopApp: () => null,
    statePath: join(scratch, "state.json"),
    runCommand: async () => ({ status: 0, stdout: '{"data":{"resources":[]}}', stderr: "" }),
    fetchImpl: async () => new Response(null, { status: 503 }),
  });
  page = await browser.newPage();
  const origin = new URL(app.url).origin;
  await page.route("**/*", (route) => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
  await page.goto(app.url);
  await page.waitForFunction(() => typeof openForm === "function");
});

afterEach(async () => {
  try {
    await page?.close();
  } finally {
    if (app) await new Promise((resolve) => app.server.close(resolve));
    if (scratch) rmSync(scratch, { recursive: true, force: true });
    app = page = scratch = undefined;
  }
});
after(async () => { await browser?.close(); });

async function submitPath(path) {
  await page.locator("#open-project-nav").click();
  await page.getByRole("dialog", { name: "Open project", exact: true }).waitFor();
  await page.fill('input[name="path"]', path);
  await page.locator('#form-dialog form [type="submit"]').click();
}

test("a folder without any Flisk project is refused and nothing is added", async () => {
  await submitPath(empty);
  await page.locator("#form-dialog .form-error:not([hidden])").waitFor();
  assert.match(await page.locator("#form-dialog .form-error").innerText(), /No Flisk project in that folder/);
  assert.equal((await (await fetch(`${new URL(app.url).origin}/api/projects`, { headers: { "x-flisk-token": app.token } })).json()).projects.length, 0);
  await page.locator("#form-dialog [data-close]").first().click();
});

test("Open project adds an existing project, which then shows in the list", async () => {
  await submitPath(project);
  await page.locator("#form-dialog .form-output").waitFor();
  assert.match(await page.locator("#form-dialog .form-output").innerText(), /Added demo-shop/);
  await page.locator('#form-dialog form [type="submit"]').click();
  await page.waitForFunction(() => !document.querySelector("#form-dialog").open);
  assert.ok(await page.getByText("demo-shop").first().isVisible());
});

test("a legacy project opens and reopening it says it is already listed", async () => {
  await submitPath(legacyProject);
  await page.locator("#form-dialog .form-output").waitFor();
  assert.match(await page.locator("#form-dialog .form-output").innerText(), /Added legacy-shop/);
  await page.locator('#form-dialog form [type="submit"]').click();
  await page.getByRole("dialog", { name: "Open project", exact: true }).waitFor({ state: "hidden" });

  await submitPath(legacyProject);
  await page.locator("#form-dialog .form-output").waitFor();
  assert.match(await page.locator("#form-dialog .form-output").innerText(), /legacy-shop is already in the list/);
  await page.locator("#form-dialog [data-close]").first().click();
});

test("the header Open project button opens the same dialog", async () => {
  await page.locator("#overview-nav").click();
  await page.locator('.page-head [data-action="open-existing-project"]').click();
  await page.getByRole("dialog", { name: "Open project", exact: true }).waitFor();
  await page.locator("#form-dialog [data-close]").first().click();
});
