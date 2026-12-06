import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { chromium } from "playwright";
import { startAppServer } from "../src/app.js";

const projects = [
  { id: "sample", name: "Sample workspace", root: "/fixtures/sample" },
  { id: "second", name: "Second workspace", root: "/fixtures/second" },
];

async function minimumLabelContrast(page, button, label) {
  const { foreground, clip } = await button.evaluate((element, text) => {
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    let node;
    while ((node = walker.nextNode())) {
      const i = node.textContent.indexOf(text);
      if (i < 0) continue;
      const range = document.createRange();
      range.setStart(node, i);
      range.setEnd(node, i + text.length);
      const rect = range.getBoundingClientRect();
      const x = Math.floor(rect.left + scrollX);
      const y = Math.floor(rect.top + scrollY);
      return {
        foreground: getComputedStyle(node.parentElement).color.match(/[\d.]+/g).slice(0, 3).map(Number),
        clip: { x, y, width: Math.ceil(rect.right + scrollX) - x, height: Math.ceil(rect.bottom + scrollY) - y },
      };
    }
    throw new Error("No label text for " + text);
  }, label);

  // Hide the glyphs without moving them so the screenshot contains the real background behind the label.
  await button.evaluate((element) => {
    element.style.setProperty("color", "transparent", "important");
    element.style.setProperty("text-shadow", "none", "important");
  });
  let png;
  try {
    png = await page.screenshot({ clip, animations: "disabled", scale: "css" });
  } finally {
    await button.evaluate((element) => {
      element.style.removeProperty("color");
      element.style.removeProperty("text-shadow");
    });
  }

  return page.evaluate(async ({ foreground, data }) => {
    const bytes = Uint8Array.from(atob(data), (char) => char.charCodeAt(0));
    const image = await createImageBitmap(new Blob([bytes], { type: "image/png" }));
    const canvas = new OffscreenCanvas(image.width, image.height);
    const ctx = canvas.getContext("2d");
    ctx.drawImage(image, 0, 0);
    const pixels = ctx.getImageData(0, 0, image.width, image.height).data;
    image.close();
    const linear = (value) => {
      const c = value / 255;
      return c <= .04045 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4;
    };
    const luminance = (r, g, b) => .2126 * linear(r) + .7152 * linear(g) + .0722 * linear(b);
    const ink = luminance(...foreground);
    let lowest = Infinity;
    for (let i = 0; i < pixels.length; i += 4) {
      const backing = luminance(pixels[i], pixels[i + 1], pixels[i + 2]);
      const ratio = (Math.max(ink, backing) + .05) / (Math.min(ink, backing) + .05);
      lowest = Math.min(lowest, ratio);
    }
    return lowest;
  }, { foreground, data: png.toString("base64") });
}

test("enabled primary button labels reach 4.5:1 in light and dark mode", { timeout: 30_000 }, async () => {
  const app = await startAppServer({
    projects,
    probe: async () => ({ state: "supported", lifecycle: true }),
    dockerCheck: async () => true,
    claudeDesktopApp: () => null,
    fetchImpl: async () => new Response(null, { status: 503 }),
    runCommand: async () => ({ status: 0, stdout: '{"data":{"resources":[]}}', stderr: "" }),
  });
  const browser = await chromium.launch();
  const results = [];
  try {
    for (const colorScheme of ["light", "dark"]) {
      const page = await browser.newPage({ colorScheme, viewport: { width: 1280, height: 800 } });
      const origin = new URL(app.url).origin;
      await page.route("**/*", (route) => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
      await page.goto(app.url);
      await page.locator(".project-row .status-label").first().waitFor();
      await page.getByText("Checking…", { exact: true }).first().waitFor({ state: "hidden" });
      if (process.env.FLISKOS_CONTRAST_CAPTURE_DIR) {
        const dir = process.env.FLISKOS_CONTRAST_CAPTURE_DIR;
        await mkdir(dir, { recursive: true });
        await page.screenshot({ path: join(dir, colorScheme + ".png"), animations: "disabled" });
      }
      await page.addStyleTag({ content: ".button { transition: none !important; }" });
      for (const [label, button] of [
        ["New project", page.locator('.head-actions [data-action="new-project"]')],
        ["Start", page.locator('.project-row .row-actions [data-action="start"]').first()],
      ]) {
        assert.equal(await button.isEnabled(), true);
        await page.mouse.move(0, 0);
        results.push({ colorScheme, label, state: "default", ratio: await minimumLabelContrast(page, button, label) });
        await button.hover();
        results.push({ colorScheme, label, state: "hover", ratio: await minimumLabelContrast(page, button, label) });
        await page.mouse.down();
        try {
          assert.equal(await button.evaluate((element) => element.matches(":active")), true);
          results.push({ colorScheme, label, state: "pressed", ratio: await minimumLabelContrast(page, button, label) });
        } finally {
          await page.mouse.move(0, 0);
          await page.mouse.up();
        }
      }
      await page.close();
    }
  } finally {
    await browser.close();
    await new Promise((resolve) => app.server.close(resolve));
  }
  assert.ok(results.every(({ ratio }) => ratio >= 4.5), JSON.stringify(results));
  console.log(JSON.stringify(results));
});
