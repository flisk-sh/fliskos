import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { homedir, tmpdir, userInfo } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { buildDemo } from "../website/demo/build.mjs";
import * as workerModule from "../website/worker.js";

const worker = workerModule.default;
const MAC_ZIP = "https://github.com/flisk-sh/fliskos/releases/latest/download/FliskOS-macOS.zip";
const MAC_DMG = MAC_ZIP.replace(/zip$/, "dmg");
const site = new URL("../website/public/", import.meta.url);
const read = (path) => readFileSync(new URL(path, site), "utf8");

describe("website worker", () => {
	it("exports only its handler, because the Workers runtime rejects anything else", () => {
		assert.deepEqual(Object.keys(workerModule), ["default"]);
	});

	it("redirects plain http to https and keeps the path and query", async () => {
		const response = await worker.fetch(new Request("http://os.flisk.si/download/mac?x=1"), {});
		assert.equal(response.status, 301);
		assert.equal(response.headers.get("location"), "https://os.flisk.si/download/mac?x=1");
	});

	it("sends /download/mac to the latest release disk image", async () => {
		const response = await worker.fetch(new Request("https://os.flisk.si/download/mac"), {});
		assert.equal(response.status, 302);
		assert.equal(response.headers.get("location"), MAC_DMG);
	});

	it("sends /download/windows to the latest Windows zip", async () => {
		const response = await worker.fetch(new Request("https://os.flisk.si/download/windows"), {});
		assert.equal(response.status, 302);
		assert.equal(response.headers.get("location"), MAC_ZIP.replace("macOS", "windows"));
	});

	it("leaves every other /download path to the static files", async () => {
		const env = { ASSETS: { fetch: () => new Response("asset", { status: 404 }) } };
		const response = await worker.fetch(new Request("https://os.flisk.si/download/linux"), env);
		assert.equal(response.status, 404);
	});
});

describe("website security headers", () => {
	const BASELINE = {
		"x-content-type-options": "nosniff",
		"x-frame-options": "SAMEORIGIN",
		"strict-transport-security": "max-age=31536000; includeSubDomains",
		"referrer-policy": "strict-origin-when-cross-origin",
		"permissions-policy": "camera=(), microphone=(), geolocation=()",
	};
	const expectBaseline = (response) => {
		for (const [name, value] of Object.entries(BASELINE)) assert.equal(response.headers.get(name), value, name);
		assert.match(response.headers.get("content-security-policy") ?? "", /frame-ancestors/);
	};

	it("are on the download redirects", async () => {
		expectBaseline(await worker.fetch(new Request("https://os.flisk.si/download/mac"), {}));
	});

	it("are on a 404 and on a normal response passed through from the assets", async () => {
		const env = { ASSETS: { fetch: (r) => (r.url.endsWith("/ok") ? new Response("hi") : new Response("nope", { status: 404 })) } };
		const ok = await worker.fetch(new Request("https://os.flisk.si/download/ok"), env);
		assert.equal(ok.status, 200);
		expectBaseline(ok);
		const missing = await worker.fetch(new Request("https://os.flisk.si/download/linux"), env);
		assert.equal(missing.status, 404);
		expectBaseline(missing);
	});

	it("keep a CSP and headers the response already has", async () => {
		const csp = "default-src 'none'; frame-ancestors 'none'";
		const env = { ASSETS: { fetch: () => new Response("x", { headers: { "content-security-policy": csp, "x-frame-options": "DENY" } }) } };
		const response = await worker.fetch(new Request("https://os.flisk.si/download/x"), env);
		assert.equal(response.headers.get("content-security-policy"), csp);
		assert.equal(response.headers.get("x-frame-options"), "DENY");
	});

	it("add frame-ancestors to a CSP that lacks it", async () => {
		const env = { ASSETS: { fetch: () => new Response("x", { headers: { "content-security-policy": "default-src 'self'" } }) } };
		const response = await worker.fetch(new Request("https://os.flisk.si/download/x"), env);
		assert.equal(response.headers.get("content-security-policy"), "default-src 'self'; frame-ancestors 'self' https://analytics.flisk.si");
	});

	it("are in public/_headers for every static file, once each, with a CSP that has frame-ancestors", () => {
		const all = read("_headers").split(/\n(?=\S)/).find((block) => block.startsWith("/*")) ?? "";
		for (const [name, value] of Object.entries(BASELINE)) {
			const lines = all.split("\n").filter((l) => l.trim().toLowerCase().startsWith(`${name}:`));
			assert.equal(lines.length, 1, `${name} must be set exactly once under /*`);
			assert.equal(lines[0].slice(lines[0].indexOf(":") + 1).trim(), value);
		}
		assert.match(all, /Content-Security-Policy: .*frame-ancestors /);
	});

	it("still lets the embedded demo be framed by this site", () => {
		const demo = read("_headers").slice(read("_headers").indexOf("/demo/*"));
		assert.match(demo, /frame-ancestors 'self'/);
	});
});

describe("website demo", () => {
	it("publishes nothing from the machine that builds it", async () => {
		const out = mkdtempSync(join(tmpdir(), "fliskos-demo-test-"));
		try {
			await buildDemo(out);
			const data = readFileSync(join(out, "data.js"), "utf8");
			assert.ok(!data.includes(homedir()), "data.js has this machine's home folder");
			assert.ok(!data.includes(userInfo().username), "data.js has this machine's user name");
			assert.match(data, /acme-shop/);
			const page = readFileSync(join(out, "index.html"), "utf8");
			assert.ok(!page.includes("__FLISK_CENTER_TOKEN__"));
			assert.ok(page.indexOf("/demo/demo-api.js") < page.indexOf("/demo/app.js"), "the stand-in API has to load before the app");
		} finally {
			rmSync(out, { recursive: true, force: true });
		}
	});
});

describe("website files", () => {
	it("installs the zip the release build produces", () => {
		const build = readFileSync(new URL("../macos/build.sh", import.meta.url), "utf8");
		assert.match(build, /FliskOS-macOS\.zip/);
		assert.ok(read("install.sh").includes(MAC_ZIP));
	});

	it("installs the zip the Windows build produces", () => {
		const build = readFileSync(new URL("../windows/build.ps1", import.meta.url), "utf8");
		assert.match(build, /FliskOS-windows\.zip/);
		assert.ok(read("install.ps1").includes(MAC_ZIP.replace("macOS", "windows")));
	});

	it("lets Flisk Analytics load from flisk.sh and send events to analytics.flisk.si", () => {
		const csp = read("_headers").match(/^\s*Content-Security-Policy: (.+)$/m)?.[1] ?? "";
		const directive = (name) => csp.split(";").map((d) => d.trim().split(/\s+/)).find(([n]) => n === name) ?? [];
		assert.ok(directive("script-src").includes("https://flisk.sh"), "script-src must allow https://flisk.sh");
		assert.ok(directive("script-src").includes("https://flisk.si"), "script-src must keep https://flisk.si");
		assert.ok(directive("connect-src").includes("https://analytics.flisk.si"), "connect-src must allow https://analytics.flisk.si");
	});

	it("has an install script sh can parse", () => {
		execFileSync("sh", ["-n", fileURLToPath(new URL("install.sh", site))]);
	});

	it("links only to files that exist", () => {
		for (const page of ["index.html", "zh/index.html", "404.html"]) {
			for (const [, path] of read(page).matchAll(/(?:src|poster|href)="\/([^"#]+)"/g)) {
				if (path === "download/mac" || path === "demo/") continue;
				assert.ok(existsSync(new URL(path, site)), `${page} links to missing /${path}`);
			}
		}
	});

	it("shares a 1200x630 PNG card as og:image and twitter:image", () => {
		const page = read("index.html");
		const og = page.match(/<meta property="og:image" content="https:\/\/os\.flisk\.si\/([^"]+)">/)?.[1];
		assert.ok(og, "index.html has no og:image on os.flisk.si");
		assert.match(og, /\.png$/);
		assert.ok(page.includes(`<meta name="twitter:image" content="https://os.flisk.si/${og}">`));
		assert.match(page, /<meta property="og:image:width" content="1200">/);
		assert.match(page, /<meta property="og:image:height" content="630">/);
		const png = readFileSync(new URL(og, site));
		assert.equal(png.subarray(0, 8).toString("hex"), "89504e470d0a1a0a", `${og} is not a PNG`);
		assert.equal(png.subarray(12, 16).toString("ascii"), "IHDR");
		assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [1200, 630]);
	});
});

describe("website analytics", () => {
	const tag = '<script defer data-domain="os.flisk.si" src="https://flisk.sh/a.js"></script>';

	it("counts visits on every page, once each, before the bar script", () => {
		for (const page of ["index.html", "zh/index.html", "404.html"]) {
			const html = read(page);
			assert.equal(html.split(tag).length, 2, `${page} should carry the analytics tag once`);
			assert.ok(html.indexOf(tag) < html.indexOf("https://flisk.si/assets/bar.js"), `${page}: tag comes before bar.js`);
		}
	});

	it("lets the site policy load the script and send the beacon, and nothing else", () => {
		const headers = read("_headers");
		const csp = headers.split("\n").find((l) => l.trim().startsWith("Content-Security-Policy:")) ?? "";
		assert.match(csp, /script-src [^;]*https:\/\/flisk\.sh/);
		assert.match(csp, /connect-src https:\/\/analytics\.flisk\.si;/);
		// the embedded demo keeps its own strict policy, with no analytics
		const demo = headers.slice(headers.indexOf("/demo/*"));
		assert.ok(!demo.includes("flisk.sh") && !demo.includes("analytics.flisk.si"));
	});

	it("keeps scripts from other sites out of the local app, whose page holds the control token", () => {
		const server = readFileSync(new URL("../src/app.js", import.meta.url), "utf8");
		const app = readFileSync(new URL("../public/index.html", import.meta.url), "utf8");
		assert.match(server, /script-src 'self'; [^"]*connect-src 'self';/);
		assert.doesNotMatch(app, /<script[^>]+src="https?:/);
	});
});

describe("website Chinese translation", () => {
	const alternates = ['hreflang="en" href="https://os.flisk.si/"', 'hreflang="zh" href="https://os.flisk.si/zh/"', 'hreflang="x-default" href="https://os.flisk.si/"'];

	it("keeps English as the default and links both pages to each other", () => {
		const en = read("index.html");
		const zh = read("zh/index.html");
		assert.match(en, /<html lang="en">/);
		assert.match(zh, /<html lang="zh-Hans">/);
		assert.match(en, /<link rel="canonical" href="https:\/\/os\.flisk\.si\/">/);
		assert.match(zh, /<link rel="canonical" href="https:\/\/os\.flisk\.si\/zh\/">/);
		for (const page of [en, zh]) for (const alt of alternates) assert.ok(page.includes(`<link rel="alternate" ${alt}>`), alt);
		assert.match(zh, /机器翻译/, "says the text is machine translated");
	});

	it("lists both pages with their alternates in the sitemap", () => {
		const sitemap = read("sitemap.xml");
		assert.ok(sitemap.includes("<loc>https://os.flisk.si/zh/</loc>"));
		assert.equal(sitemap.split('hreflang="zh"').length - 1, 2);
	});

	it("never redirects by browser language and labels the copy buttons in the page language", () => {
		const js = read("site.js");
		assert.doesNotMatch(js, /navigator\.language/);
		assert.match(js, /document\.documentElement\.lang/);
		assert.ok(js.includes("已复制 ✓"));
	});
});

describe("website language picker", () => {
	const SITE_LANGUAGES = [
		{ hreflang: "en", lang: "en", name: "English", href: "/" },
		{ hreflang: "zh", lang: "zh-Hans", name: "中文", href: "/zh/" },
	];
	const pages = { en: "index.html", zh: "zh/index.html" };

	// The picker block and its rows, read from the page's header.
	const picker = (page) => {
		const block = read(page).match(/<details class="lang-picker">[\s\S]*?<\/details>/)?.[0] ?? "";
		const rows = [...block.matchAll(/<a href="([^"]+)" hreflang="([^"]+)" lang="([^"]+)"( aria-current="true")?>([^<]+)<\/a>/g)].map(
			([, href, hreflang, lang, current, name]) => ({ href, hreflang, lang, name, current: Boolean(current) }),
		);
		return { block, rows };
	};

	it("is a real details and summary with the label Language, inside the header nav", () => {
		for (const page of Object.values(pages)) {
			const { block } = picker(page);
			assert.ok(block, `${page} has no language picker`);
			assert.match(block, /<summary aria-label="Language">/);
			assert.match(read(page), /<nav class="wrap" aria-label="Site">[\s\S]*<details class="lang-picker">[\s\S]*<\/nav>/);
		}
	});

	it("lists exactly the languages the site serves, English first, each in its own name", () => {
		for (const page of Object.values(pages)) {
			const { rows } = picker(page);
			assert.deepEqual(
				rows.map(({ hreflang, lang, name, href }) => ({ hreflang, lang, name, href })),
				SITE_LANGUAGES,
				page,
			);
		}
	});

	it("marks only the current language with aria-current", () => {
		assert.deepEqual(
			picker(pages.en).rows.map((row) => row.current),
			[true, false],
		);
		assert.deepEqual(
			picker(pages.zh).rows.map((row) => row.current),
			[false, true],
		);
	});

	it("shows the current language's label on the pill", () => {
		assert.match(picker(pages.en).block, /<span>EN<\/span>/);
		assert.match(picker(pages.zh).block, /<span>中文<\/span>/);
	});

	it("replaces the old plain-link switcher instead of keeping two", () => {
		for (const page of Object.values(pages)) {
			const header = read(page).match(/<header class="top">[\s\S]*?<\/header>/)?.[0] ?? "";
			assert.ok(header, `${page} has no header`);
			// Every language link in the header must sit inside the picker's menu: no plain link anywhere else.
			const outsidePicker = header.replace(/<details class="lang-picker">[\s\S]*?<\/details>/, "");
			assert.doesNotMatch(outsidePicker, /hreflang=/, `${page} has a language link outside the picker`);
			assert.equal(header.match(/hreflang=/g)?.length, SITE_LANGUAGES.length, page);
		}
	});

	it("never picks a language from the browser", () => {
		const worker = readFileSync(new URL("../worker.js", site), "utf8");
		for (const source of [read("site.js"), worker]) assert.doesNotMatch(source, /navigator\.language|accept-language/i);
	});
});

describe("website llms.txt", () => {
	const LLMS = "llms.txt";

	it("publishes a plain-text summary that names the product and links to real pages", () => {
		assert.ok(existsSync(new URL(LLMS, site)), "website/public/llms.txt is missing");
		const text = read(LLMS);
		assert.match(text, /^# FliskOS/m);
		assert.ok(text.includes("https://os.flisk.si/"), "links to the home page");
		assert.ok(text.includes("https://os.flisk.si/download/mac"), "links to the macOS download");
		assert.ok(text.includes("https://os.flisk.si/demo/"), "links to the live demo");
	});

	it("is served as text/plain and cached by the static host", () => {
		const headers = read("_headers");
		const rule = headers.split(/\n\s*\n/).find((block) => block.trimStart().startsWith("/llms.txt"));
		assert.ok(rule, "a /llms.txt rule is required");
		assert.match(rule, /Content-Type:\s*text\/plain/);
		assert.match(rule, /Cache-Control:\s*public, max-age=\d+/);
	});

	it("passes the static file through the worker unchanged", async () => {
		const body = read(LLMS);
		const env = { ASSETS: { fetch: () => new Response(body, { headers: { "content-type": "text/plain; charset=utf-8" } }) } };
		const response = await worker.fetch(new Request("https://os.flisk.si/llms.txt"), env);
		assert.equal(response.status, 200);
		assert.match(response.headers.get("content-type") ?? "", /^text\/plain/);
		assert.equal(await response.text(), body);
	});
});

describe("website security.txt", () => {
	const file = () => read(".well-known/security.txt");

	it("publishes a contact and a canonical URL under /.well-known/", () => {
		const text = file();
		assert.match(text, /^Contact: https:\/\/github\.com\/flisk-sh\/fliskos\/security\/advisories\/new$/m);
		assert.match(text, /^Canonical: https:\/\/os\.flisk\.si\/\.well-known\/security\.txt$/m);
		assert.match(text, /^Preferred-Languages: en$/m);
	});

	it("has not expired yet", () => {
		const expires = file().match(/^Expires: (\S+)$/m)?.[1];
		assert.ok(expires, "security.txt has no Expires line");
		assert.ok(!Number.isNaN(Date.parse(expires)), `bad Expires date: ${expires}`);
		assert.ok(Date.parse(expires) > Date.now(), "security.txt has expired: bump the Expires line");
	});

	it("is served as plain text and is cacheable", () => {
		const block = read("_headers").split(/\n(?=\S)/).find((b) => b.startsWith("/.well-known/security.txt")) ?? "";
		assert.match(block, /^\/\.well-known\/security\.txt$/m);
		assert.match(block, /Content-Type: text\/plain; charset=utf-8/);
		assert.match(block, /Cache-Control: public, max-age=86400/);
	});
});

describe("website typeface", () => {
	const link = '<link rel="stylesheet" href="https://flisk.si/assets/fonts/flisk-sans.css?v=1">';
	const headers = read("_headers");
	const policies = headers.split("\n").filter((l) => l.trim().startsWith("Content-Security-Policy:"));
	const directive = (csp, name) => csp.split(";").map((d) => d.trim().split(/\s+/)).find(([n]) => n === name) ?? [];
	const isExactHttpsFliskSiSource = (value) => {
		try {
			const url = new URL(value);
			return url.protocol === "https:" && url.hostname === "flisk.si";
		} catch {
			return false;
		}
	};

	it("links Flisk Sans before the site stylesheet on every page", () => {
		for (const page of ["index.html", "zh/index.html", "404.html"]) {
			const html = read(page);
			assert.ok(html.includes(link), `${page} has no Flisk Sans stylesheet`);
			assert.ok(html.indexOf(link) < html.indexOf('href="/site.css"'), `${page}: font link comes before site.css`);
		}
	});

	it("allows the stylesheet and the font files in the site policy and the demo policy, and no other font host", () => {
		assert.equal(policies.length, 2, "the site policy and the demo policy");
		for (const csp of policies) {
			assert.ok(directive(csp, "style-src").some(isExactHttpsFliskSiSource), "style-src must allow https://flisk.si");
			assert.deepEqual(directive(csp, "font-src"), ["font-src", "https://raw.githubusercontent.com"]);
			assert.doesNotMatch(csp, /fonts\.(googleapis|gstatic)\.com/);
		}
	});

	it("drops the old system and Inter stacks from the site", () => {
		const css = read("site.css");
		assert.match(css, /--sans: "Flisk Sans", system-ui, sans-serif;/);
		assert.doesNotMatch(css, /-apple-system|Segoe UI|"Inter"/);
	});

	it("says on both pages where the font loads from", () => {
		for (const page of ["index.html", "zh/index.html"]) {
			const html = read(page);
			// The sentence names the host without a scheme, so compare whole words.
			const words = html.split(/[^a-z0-9.-]+/i);
			assert.ok(words.includes("raw.githubusercontent.com"), page);
		}
	});

	it("gives the built demo Flisk Sans too, while the app itself keeps the system font", async () => {
		const out = mkdtempSync(join(tmpdir(), "fliskos-font-"));
		try {
			await buildDemo(out);
			const page = readFileSync(join(out, "index.html"), "utf8");
			assert.ok(page.includes(link));
			assert.ok(page.indexOf(link) < page.indexOf("<style>"));
			assert.ok(!page.includes("SF Pro Text"));
			assert.match(page, /font-family: "Flisk Sans", system-ui, sans-serif;/);
		} finally {
			rmSync(out, { recursive: true, force: true });
		}
	});
});
