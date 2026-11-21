#!/usr/bin/env node
// Count a pi session's `subagent` tool calls per child agent name.
//   node pi-delegation.mjs <session.jsonl>...
//   node pi-delegation.mjs --for <dir> [--all]
// --for resolves ~/.pi/agent/sessions/<encoded>/ (PI_SESSIONS_DIR overrides the root),
// where <encoded> is the absolute dir with "/" -> "-" and "--" on both sides, and
// reads the newest .jsonl there (or every file with --all).
// One line per file: "<total> {json of {agent: count}} <path>".
// Also checks each session and prints one "violation: ..." line per breach to stderr, exit 1:
//   - a bg_wait with no timeoutMs, or a timeoutMs above 600000 (10 minutes);
//   - one subagent call that starts more than the child cap (4, or --max-children <n>) children;
//   - a subagent brief or a bash command containing "--amend".
import { readFileSync, readdirSync, existsSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { homedir } from "node:os";

const sessionsRoot = () => process.env.PI_SESSIONS_DIR || join(homedir(), ".pi", "agent", "sessions");
const encode = (dir) => `--${resolve(dir).replace(/^\/+/, "").split("/").join("-")}--`;
const die = (m) => { console.error(`pi-delegation: ${m}`); process.exit(2); };

const MAX_WAIT_MS = 600000;
let maxChildren = 4; // the pack default: at most 4 concurrent pi children

function scan(path) {
  const counts = Object.create(null);
  const problems = [];
  for (const line of readFileSync(path, "utf8").split("\n")) {
    let o;
    try { o = JSON.parse(line); } catch { continue; }
    const parts = o?.message?.content;
    if (!Array.isArray(parts)) continue;
    for (const p of parts) {
      if (p?.type !== "toolCall") continue;
      const a = p.arguments ?? {};
      if (/--amend\b/.test(JSON.stringify(a)) && (p.name === "subagent" || p.name === "bash")) {
        problems.push(`${p.name} call contains "--amend" (commits are never amended by a child)`);
      }
      if (p.name === "bg_wait") {
        if (typeof a.timeoutMs !== "number") problems.push("bg_wait without timeoutMs (its fallback window is 30 minutes)");
        else if (a.timeoutMs > MAX_WAIT_MS) problems.push(`bg_wait timeoutMs ${a.timeoutMs} is above ${MAX_WAIT_MS}`);
      }
      if (p.name !== "subagent") continue;
      const list = a.tasks?.length ? a.tasks : a.args?.tasks?.length ? a.args.tasks : [a];
      if (list.length > maxChildren) problems.push(`one subagent call starts ${list.length} children, above the cap of ${maxChildren}`);
      for (const t of list) {
        const name = String((typeof t === "object" && t !== null ? t.agent : t) ?? "unknown");
        counts[name] = (counts[name] ?? 0) + 1;
      }
    }
  }
  return { counts, problems };
}

function fromFor(dir, all) {
  const folder = join(sessionsRoot(), encode(dir));
  if (!existsSync(folder)) die(`no session folder for ${resolve(dir)} (looked in ${folder})`);
  const files = readdirSync(folder).filter((f) => f.endsWith(".jsonl")).map((f) => join(folder, f))
    .sort((x, y) => statSync(y).mtimeMs - statSync(x).mtimeMs || y.localeCompare(x));
  if (!files.length) die(`no .jsonl session file in ${folder}`);
  return all ? files : files.slice(0, 1);
}

const argv = process.argv.slice(2);
const capAt = argv.indexOf("--max-children");
if (capAt >= 0) {
  maxChildren = Number(argv[capAt + 1]);
  if (!Number.isInteger(maxChildren) || maxChildren < 1) die("--max-children needs a positive integer");
  argv.splice(capAt, 2);
}
const forAt = argv.indexOf("--for");
let paths;
if (forAt >= 0) {
  const dir = argv[forAt + 1];
  if (!dir) die("--for needs a directory");
  paths = fromFor(dir, argv.includes("--all"));
} else {
  paths = argv.filter((a) => !a.startsWith("--"));
  if (!paths.length) die("usage: pi-delegation.mjs <session.jsonl>... | --for <dir> [--all] [--max-children <n>]");
}
let failed = false;
for (const p of paths) {
  if (!existsSync(p)) die(`no such session file: ${p}`);
  const { counts, problems } = scan(p);
  const total = Object.values(counts).reduce((a, b) => a + b, 0);
  console.log(`${String(total).padStart(3)} ${JSON.stringify(counts)} ${p}`);
  for (const m of problems) console.error(`violation: ${m} (${p})`);
  if (problems.length) failed = true;
}
if (failed) process.exit(1);
