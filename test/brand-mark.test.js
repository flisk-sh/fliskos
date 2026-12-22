import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

// Every FliskOS icon is a file delivered from flisk-sh/flisk-emoji (its docs/adr/0003); nothing here draws the logo again.
const html = readFileSync(new URL("../public/index.html", import.meta.url), "utf8");
const icon = readFileSync(new URL("../public/logo.svg", import.meta.url), "utf8");

describe("brand mark", () => {
	it("shows the delivered logo in the sidebar and as the favicon, and serves it", async () => {
		assert.match(html.match(/<span class="brand-mark">([\s\S]*?)<\/span>/)[1], /^<img src="\/logo\.svg" alt=""/);
		assert.match(html, /<link rel="icon" type="image\/svg\+xml" href="\/logo\.svg"/);
		assert.match(icon, /^<svg [^>]*aria-label="FliskOS"/);
		const server = readFileSync(new URL("../src/app.js", import.meta.url), "utf8");
		assert.match(server, /url\.pathname === "\/logo\.svg"/);
	});

	it("gives the brand mark no accent tile of its own", () => {
		const rules = html.match(/[^{}]*\.brand-mark[^{}]*\{[^}]*\}/g).join("\n");
		assert.doesNotMatch(rules, /background|box-shadow|border-radius|font/);
	});

	it("shows the same file on the macOS splash while the server starts", () => {
		const swift = readFileSync(new URL("../macos/main.swift", import.meta.url), "utf8");
		assert.match(swift, /\/app\/public\/logo\.svg/);
		assert.match(swift, /<div class=m>\\\(logo\)<\/div>/);
	});

	it("uses the logo, not a letter, for the FliskOS empty states", () => {
		for (const file of ["app.js", "os.js"]) {
			const js = readFileSync(new URL(`../public/${file}`, import.meta.url), "utf8");
			assert.doesNotMatch(js, /class="empty-icon" aria-hidden="true">F</, file);
		}
	});
});

describe("os.flisk.si icons", () => {
	it("links icons Google can show: the logo SVG, a favicon.ico and a PNG whose size is a multiple of 48", () => {
		for (const page of ["index.html", "404.html"]) {
			const site = readFileSync(new URL(`../website/public/${page}`, import.meta.url), "utf8");
			assert.match(site, /<link rel="icon" type="image\/svg\+xml" href="\/logo.svg">/, page);
			assert.match(site, /<link rel="icon" href="\/favicon.ico"/, page);
		}
		const index = readFileSync(new URL("../website/public/index.html", import.meta.url), "utf8");
		const png = index.match(/<link rel="icon" type="image\/png" sizes="(\d+)x\1" href="\/icon-192.png">/);
		assert.ok(png && Number(png[1]) % 48 === 0);
		const bytes = readFileSync(new URL("../website/public/icon-192.png", import.meta.url));
		assert.equal(bytes.readUInt32BE(16), 192);
	});
});
