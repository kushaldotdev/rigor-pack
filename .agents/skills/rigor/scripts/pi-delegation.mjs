#!/usr/bin/env node
// Count a pi session's `subagent` tool calls per child agent name.
//   node pi-delegation.mjs <session.jsonl>...
//   node pi-delegation.mjs --for <dir> [--all] [--since <ISO time>]
// --for resolves ~/.pi/agent/sessions/<encoded>/ (PI_SESSIONS_DIR overrides the root),
// where <encoded> is the absolute dir with "/" -> "-" and "--" on both sides, and
// reads the newest .jsonl there (or every file with --all).
// --since <ISO time> scopes a fix round: a session line whose `timestamp` is before that time is ignored
// (counts and violations alike), so a breach from an earlier round does not repeat. A line with no
// timestamp is kept.
// One line per file: "<total> {json of {agent: count}} <path>".
// Also checks each session and prints one "violation: ..." line per breach to stderr, exit 1:
//   - a bg_wait with no timeoutMs, or a timeoutMs above 600000 (10 minutes);
//   - one subagent call that starts more than the child cap (4, or --max-children <n>) children;
//   - a bash command that executes `git commit ... --amend` (see executesAmend): the text "--amend" in a
//     heredoc body, a quoted string (a commit message, an echo), a grep or a subagent brief is no amend.
import { readFileSync, readdirSync, existsSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { homedir } from "node:os";

const sessionsRoot = () => process.env.PI_SESSIONS_DIR || join(homedir(), ".pi", "agent", "sessions");
const encode = (dir) => `--${resolve(dir).replace(/^\/+/, "").split("/").join("-")}--`;
const die = (m) => { console.error(`pi-delegation: ${m}`); process.exit(2); };

const MAX_WAIT_MS = 600000;
let maxChildren = 4; // the pack default: at most 4 concurrent pi children

function simpleCommands(text) {
  const out = [];
  const heredocs = [];
  let words = [];
  let word = null;
  let quote = null;
  const endWord = () => { if (word !== null) words.push(word); word = null; };
  const endCommand = () => { endWord(); if (words.length) out.push(words); words = []; };
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quote) {
      if (c === quote) quote = null;
      else if (c === "\\" && quote === '"' && i + 1 < text.length) word += text[++i];
      else word += c;
    } else if (c === "'" || c === '"') { quote = c; word ??= ""; }
    else if (c === "\\" && i + 1 < text.length) {
      const escaped = text[++i];
      if (escaped !== "\n") word = (word ?? "") + escaped;
    }
    else if (c === "#" && word === null) { while (i + 1 < text.length && text[i + 1] !== "\n") i++; }
    else if (c === "<" && text[i + 1] === "<" && text[i + 2] !== "<" && text[i - 1] !== "<") {
      const here = /^<<(-?)[ \t]*(['"]?)([\w-]+)\2/.exec(text.slice(i));
      if (here) {
        endWord();
        heredocs.push({ trimTabs: here[1] === "-", delimiter: here[3] });
        i += here[0].length - 1;
      } else word = (word ?? "") + c;
    }
    else if (c === "\n") {
      endCommand();
      for (const { trimTabs, delimiter } of heredocs.splice(0)) {
        while (i + 1 < text.length) {
          const newline = text.indexOf("\n", i + 1);
          const line = text.slice(i + 1, newline < 0 ? text.length : newline);
          i = newline < 0 ? text.length : newline;
          if ((trimTabs ? line.replace(/^\t+/, "") : line) === delimiter) break;
        }
      }
    }
    else if (/\s/.test(c) && c !== "\n") endWord();
    else if (c === ";" || c === "&" || c === "|") endCommand();
    else word = (word ?? "") + c;
  }
  endCommand();
  return out;
}

const WRAPPERS = new Set(["env", "sudo", "time", "command", "nice", "nohup", "exec"]);
const GIT_VALUE_OPTIONS = new Set(["-C", "-c", "--git-dir", "--work-tree", "--namespace", "--exec-path"]);
const COMMIT_VALUE_OPTIONS = new Set(["-m", "--message", "-F", "--file", "-C", "-c", "--author", "--date", "-t", "--template"]);

// True when the command runs `git commit` with --amend: the git word is a command word (after env
// assignments and wrappers), the amend flag is a flag of that commit and not the value of -m/-F.
// `bash -c '...'`, `sh -c` and `eval` are followed one level into their script text.
function executesAmend(cmd, depth = 0) {
  if (depth > 3) return false;
  for (const words of simpleCommands(cmd)) {
    let i = 0;
    while (i < words.length && (/^[A-Za-z_][A-Za-z0-9_]*=/.test(words[i]) || WRAPPERS.has(words[i]))) i++;
    if (words[i] === "timeout") i += 2;
    const head = words[i];
    if (head === "git") {
      i++;
      while (i < words.length && words[i].startsWith("-")) i += GIT_VALUE_OPTIONS.has(words[i]) ? 2 : 1;
      if (words[i] !== "commit") continue;
      for (i++; i < words.length; i++) {
        if (words[i] === "--") break;
        if (words[i] === "--amend") return true;
        if (COMMIT_VALUE_OPTIONS.has(words[i])) i++;
      }
    } else if (["bash", "sh", "zsh", "dash"].includes(head)) {
      const c = words.indexOf("-c", i + 1);
      if (c >= 0 && words[c + 1] !== undefined && executesAmend(words[c + 1], depth + 1)) return true;
    } else if (head === "eval" && executesAmend(words.slice(i + 1).join(" "), depth + 1)) return true;
  }
  return false;
}

function scan(path, since = null) {
  const counts = Object.create(null);
  const problems = [];
  for (const line of readFileSync(path, "utf8").split("\n")) {
    let o;
    try { o = JSON.parse(line); } catch { continue; }
    if (since !== null && Date.parse(o?.timestamp) < since) continue;
    const parts = o?.message?.content;
    if (!Array.isArray(parts)) continue;
    for (const p of parts) {
      if (p?.type !== "toolCall") continue;
      const a = p.arguments ?? {};
      if (p.name === "bash" && typeof a.command === "string" && executesAmend(a.command)) {
        problems.push('bash call runs "git commit --amend" (commits are never amended by a child)');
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
const sinceAt = argv.indexOf("--since");
let since = null;
if (sinceAt >= 0) {
  since = Date.parse(argv[sinceAt + 1]);
  if (!Number.isFinite(since)) die("--since needs an ISO time");
  argv.splice(sinceAt, 2);
}
const forAt = argv.indexOf("--for");
let paths;
if (forAt >= 0) {
  const dir = argv[forAt + 1];
  if (!dir) die("--for needs a directory");
  paths = fromFor(dir, argv.includes("--all"));
} else {
  paths = argv.filter((a) => !a.startsWith("--"));
  if (!paths.length) die("usage: pi-delegation.mjs <session.jsonl>... | --for <dir> [--all] [--max-children <n>] [--since <ISO>]");
}
let failed = false;
for (const p of paths) {
  if (!existsSync(p)) die(`no such session file: ${p}`);
  const { counts, problems } = scan(p, since);
  const total = Object.values(counts).reduce((a, b) => a + b, 0);
  console.log(`${String(total).padStart(3)} ${JSON.stringify(counts)} ${p}`);
  for (const m of problems) console.error(`violation: ${m} (${p})`);
  if (problems.length) failed = true;
}
if (failed) process.exit(1);
