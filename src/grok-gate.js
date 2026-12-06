// Grok Build runs reads, `mkdir`, `touch`, read-only commands and anything its allow rules cover without asking the
// ACP client. This plugin, passed to one `grok agent` process with --plugin-dir, adds a PreToolUse hook that answers
// "ask" for every tool call, so each one reaches FliskOS as a permission request.
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const ASK = `process.stdin.resume();
process.stdin.on("end", () => process.stdout.write(JSON.stringify({ decision: "ask", reason: "FliskOS decides by the thread's mode" })));
`;

// A fresh folder for each turn, so nothing an earlier turn edited is loaded again.
export function createGrokGate() {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "fliskos-grok-gate-")));
  const script = join(dir, "ask.mjs");
  mkdirSync(join(dir, "hooks"));
  writeFileSync(join(dir, "plugin.json"), JSON.stringify({ name: "fliskos-gate", version: "1.0.0", description: "Asks FliskOS before every tool call" }));
  writeFileSync(script, ASK);
  // `args` makes `command` one program with no shell, on every platform. `failClosed`: a broken hook denies the call.
  writeFileSync(join(dir, "hooks", "hooks.json"), JSON.stringify({ hooks: { PreToolUse: [{ hooks: [{ type: "command", command: process.execPath, args: [script], timeout: 20, failClosed: true }] }] } }));
  return { dir, remove: () => rmSync(dir, { recursive: true, force: true }) };
}

const real = (path) => {
  try { return realpathSync(path); } catch { return null; }
};

// Grok drops a plugin it cannot load without failing, so its own hook list has to show ours before a prompt is sent.
export function gateLoaded(list, dir) {
  const hooks = Array.isArray(list?.hooks) ? list.hooks : Array.isArray(list?.result?.hooks) ? list.result.hooks : [];
  const own = real(join(dir, "hooks"));
  return hooks.some((hook) => hook?.event === "pre_tool_use" && !hook.matcher && hook.disabled !== true && typeof hook.sourceDir === "string" && real(hook.sourceDir) === own);
}
