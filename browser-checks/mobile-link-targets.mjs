import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { chromium } from "playwright";

const landing = "https://fliskos.test";
const publicFile = (name) => fileURLToPath(new URL(`../website/public/${name}`, import.meta.url));

test("landing page links have 44px targets on a 375px viewport", async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 375, height: 812 }, reducedMotion: "reduce" });
    await page.route("**/*", (route) => {
      const url = route.request().url();
      if (url === `${landing}/`) return route.fulfill({ path: publicFile("index.html") });
      if (url === `${landing}/site.css`) return route.fulfill({ path: publicFile("site.css") });
      return route.abort();
    });
    await page.goto(landing);

    for (const [region, name] of [
      ["header", "FliskOS"],
      ["header", "Try it"],
      ["header", "Download"],
      ["header", "GitHub"],
      [".hero", "Try it right here"],
      [".hero", "Also on Windows"],
      [".hero", "Read the source"],
      ["footer", "GitHub"],
    ]) {
      const link = page.locator(region).getByRole("link", { name, exact: true });
      const box = await link.boundingBox();
      assert.ok(box && box.height >= 44, `${region} link "${name}" is ${box?.height ?? 0}px tall`);
    }
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 375);
  } finally {
    await browser.close();
  }
});
