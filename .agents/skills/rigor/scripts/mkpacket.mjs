#!/usr/bin/env node
// Build an implementer packet: task text + chain preferences + pack rules + project rules.
//   node mkpacket.mjs --slug S --wt W --base B --branch BR --task FILE --out FILE
//                     [--ref R] [--task-id T] [--band B] [--kind K] [--deliverables A,B]
//                     [--change behaviour|refactor] [--role implementer|takeover|fix]
//                     [--l1-id ID] [--project-rules FILE] [--repo DIR] [--findings FILE]
// --repo (default cwd) supplies .audit/<slug>.preferences.md (required),
// docs/agents/packet-rules.md (used when --project-rules is absent) and
// docs/agents/workflow.md (read for the "Self-review lenses" line when --band is given).
// --findings FILE (role fix): the task's findings file (findings.mjs); `findings.mjs open` runs on it and its
// open rows are pasted verbatim at the end of the TASK block. Every packet also names the task's findings file
// ({wt}/tmp/findings-<ticket>-<task>.tsv) as the place self-review rows go.
// <ref> is a tracker issue number ("364") or a unit id ("U2").
// <task-id> names the task inside the ticket ("T2", default "T1"); it fills {task}, so the
// self-review file {wt}/tmp/cr-{ticket}-{task}.md is one per task.
// <band> is the ticket's band: easy, medium, hard or critical. It fills {lenses} in packet rule 6
// from the workflow.md line "Self-review lenses: standards+spec always; blast-radius at medium;
// interrogate at hard and critical" (clauses split on ";", each "<lens> always" or
// "<lens> at <band>[, <band>][ and <band>]"); when the line has a backticked span, only the first
// one is read, so a trailing note is ignored. standards+spec always runs. Without --band, or
// without that line, the self-review is standards+spec only. A bad band, lens or clause exits 2.
// <kind> is code (default) or assessment: a task whose product is an outcome, a report or a doc of
// claims. assessment adds the interrogate lens whatever the band; nothing else the band drives
// changes. A bad kind exits 2.
// <base> must be an ancestor of, or equal to, <branch>'s tip in <wt> (git merge-base --is-ancestor),
// so a packet built with a stale base fails here instead of in the implementer's run; it exits 2,
// and so does a base, branch or worktree git cannot resolve.
// {lens_briefs} in packet rule 6 becomes one read-only child brief per required lens, naming that
// lens's body under {wt}/.agents/skills/code-review/references/, so the implementer copies it
// instead of briefing a child from its own summary. Every self-review loop runs those briefs, in
// parallel. {probe} is the one probe brief, or why there is none: a probe (a child that runs its
// attacks in a throwaway copy, templates/self-review.txt) runs once, on the final loop, for the
// blast-radius and interrogate lenses the band requires, and only when --band is hard or critical
// and --change is behaviour (the default). --change refactor marks a task that keeps behaviour: its
// read-only lenses are the whole self-review. A bad change exits 2. --deliverables is a
// comma-separated list of the deliverable files the task names; it fills each brief (default
// "none").
// <role> fills {delegate} in packet rule 5: implementer (default, the builder) delegates by the TASK line's
// size; takeover (CHAIN.md step 4.5) does the work itself with no worker or scout. Both keep the
// in-turn wait: a takeover that ends its turn while a self-review child runs reads as finished.
// A bad role exits 2.
// Rule 6 points at the method and tools of the rigor skill this script runs from ({rigor}), not at the
// worktree's copy, which may predate them. It also gets the commands that keep the self-review's
// form right by construction: {packet}
// (this packet's absolute path, --out), {briefs} ({wt}/tmp/lens-briefs-{ticket}-{task}, where
// lens-brief.mjs writes the children's briefs), {cr} (the self-review file) and {lens_check}: the
// workflow.md line "Lens check: `<command>`" (first backticked span), its {band}, {kind}, {wt} and
// {repo} filled from this build (--repo resolved), which the implementer runs right after launching
// the loop-1 lens children. Without --band, or without that line, {lens_check} says there is none.
// The project rules file's "## Architecture rules" section, when present, is lifted out of the
// PROJECT RULES block and inlined as ARCHITECTURE RULES right after the task, so no implementer or
// reviewer has to open another file for the checklist; rule 6 asks the standards lens to end with a
// fixed ARCHITECTURE block. The skill files own the architecture text, so the section quotes them
// instead of copying: a line of the exact form "INLINE: <path>#<Heading>" (path relative to the
// repo root; tried against --repo, then --wt, then the root the pack is installed in) becomes
// "From <path> → <Heading> (source of truth; read the file for more):" and that heading's section,
// up to the next heading of the same or higher level (headings inside ``` fences do not count).
// A missing file or heading exits 2 naming both. Every other line of the section is the project's
// own binding and stays as written.
// A hard or critical task file must also carry an ARCHITECTURE section (a line starting
// "ARCHITECTURE"): the modules the task adds or changes and their deletion-test result, or
// "ARCHITECTURE: none" with the reason. Without one, or with one that names no module (a backticked
// name or a path) or no deletion test, the build exits 2.
// The chain's class ledger, .audit/<slug>.classes.md under --repo, when it exists, adds a REVIEW
// CLASSES section after the standing orders: the 5 classes with the most lines, each with its count
// and the newest fix shape, most frequent first (ties: the newer class first). A ledger line reads
// "- <class> | <ticket> <task> r<round> | <fix shape>"; a trailing "(...)" on the class (a repeat
// note) is dropped before counting, and a fix shape of "?" does not count as the newest. Other lines
// are ignored. No ledger, or no line in it, adds no section. Class names are normalised before
// counting (case, spacing and punctuation folded), so "Docs over-claim" and "docs  overclaim." are one
// class, and a ticket+class pair counts once: three rounds of it in one ticket are one line of
// evidence. An alias file .audit/<slug>.class-aliases next to the ledger, one "alias => canonical"
// line per alias (same normalisation on both sides), folds names a human reads as one class.
// A "last closed by" value that names a ruling rather than a fix (it reads "ruling", "ruled" or
// "scope ruling") does not count as the newest fix shape: a ledger line records a fix.
// <l1-id> is the L1 agent id the builder can question and reports to; rule 5 gets it with the
// adapter's question call, and rule 10 its report call. It is never taken from the environment: the
// builder that runs mkpacket is not L1, so its own id is the wrong one. Without --l1-id the packet
// says to ask at the report.
// <role> fix builds the packet for the fix-round builder (CHAIN.md step 4.4): the review's findings in the
// TASK block, one standards + spec loop over the fix commits aimed at the returned classes, menial runs
// to the project's helper route. Rule 6's briefs are then that one loop's: a single standards + spec
// child over the task range with the class sweep, plus the targeted probe when the task gets one. A
// third round of a prod finding carries L0's structural brief (scope ruling, ORACLE crossed, mutant
// table) in the task file.
// The task file must carry an ORACLE section (a line starting "ORACLE", optionally a markdown
// heading): what right looks like, as CHAIN.md -> The builder packet says. Without one the
// build exits 2: a builder with no oracle optimises the rules it can check.
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { join, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { expandInline } from "./inline.mjs";

const die = (m) => { console.error(`mkpacket: ${m}`); process.exit(2); };

const args = {};
const argv = process.argv.slice(2);
for (let i = 0; i < argv.length; i++) {
  const a = argv[i];
  if (!a.startsWith("--")) die(`unexpected argument ${a}`);
  const v = argv[i + 1];
  if (v === undefined || v.startsWith("--")) die(`${a} needs a value`);
  args[a.slice(2)] = v;
  i++;
}
for (const k of ["slug", "wt", "base", "branch", "task", "out"]) if (!args[k]) die(`--${k} is required`);

const anc = spawnSync("git", ["-C", args.wt, "merge-base", "--is-ancestor", args.base, args.branch], { encoding: "utf8" });
if (anc.status === 1) die(`--base ${args.base} is not an ancestor of ${args.branch}'s tip in ${args.wt}: the base is stale; take the branch tip again`);
if (anc.status !== 0) die(`cannot check --base ${args.base} against ${args.branch} in ${args.wt}: ${(anc.stderr || anc.error?.message || "").trim()}`);

const repo = resolve(args.repo ?? process.cwd());
const script = dirname(fileURLToPath(import.meta.url));
const read = (p, what) => { try { return readFileSync(p, "utf8"); } catch (e) { die(`cannot read ${what} ${p}: ${e.code ?? e.message}`); } };

const prefsPath = join(repo, ".audit", `${args.slug}.preferences.md`);
if (!existsSync(prefsPath)) die(`no preferences at ${prefsPath}`);
const prefs = read(prefsPath, "preferences");

// One class name: case, spacing and punctuation folded, so two spellings of one class count once.
const normClass = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

// "alias => canonical" lines beside the ledger, read before counting.
function classAliases(slug) {
  const p = join(repo, ".audit", `${slug}.class-aliases`);
  const map = new Map();
  if (!existsSync(p)) return map;
  for (const line of read(p, "class aliases").split("\n")) {
    const m = line.match(/^\s*([^=#][^=]*?)\s*=>\s*([^=]+?)\s*$/);
    if (!m) continue;
    const from = normClass(m[1]);
    const to = m[2].trim();
    if (from && to) map.set(from, to);
  }
  return map;
}

// A fix shape, or null when the cell has none yet ("?") or names a ruling, not a fix.
function fixShape(cell) {
  const fix = cell.trim();
  if (!fix || fix.startsWith("?")) return null;
  if (/^\W*(?:the\s+)?(?:scope\s+)?rul(?:e|ed|ing)\b/i.test(fix)) return null;
  return fix;
}

function topClasses(text, n = 5, aliases = new Map()) {
  const seen = new Map(); // canonical class -> { count, last, fix }
  const counted = new Set(); // "ticket::class", so a class counts once per ticket
  text.split("\n").forEach((line, i) => {
    const m = line.match(/^- (.+?) \| (.+?) \| (.*)$/);
    if (!m) return;
    const raw = m[1].replace(/\s*\([^()]*\)\s*$/, "").trim();
    if (!raw) return;
    const key = normClass(raw);
    const alias = aliases.get(key);
    const canon = normClass(alias ?? raw);
    const ticket = m[2].trim().split(/\s+/)[0]; // one line of evidence per ticket and class
    const row = seen.get(canon) ?? { count: 0, last: -1, fix: null, name: alias ?? raw };
    if (alias) row.name = alias; // the alias file's spelling is the canonical one
    if (!counted.has(`${ticket}::${canon}`)) { row.count += 1; counted.add(`${ticket}::${canon}`); }
    row.last = i;
    const fix = fixShape(m[3]);
    if (fix) row.fix = fix;
    seen.set(canon, row);
  });
  return [...seen].sort((a, b) => b[1].count - a[1].count || b[1].last - a[1].last).slice(0, n);
}
const classesPath = join(repo, ".audit", `${args.slug}.classes.md`);
const top = existsSync(classesPath) ? topClasses(read(classesPath, "class ledger"), 5, classAliases(args.slug)) : [];
const classBlock = top.length
  ? `\n\nREVIEW CLASSES (the chain's most frequent act-on review classes, from .audit/${args.slug}.classes.md; check your range for each before you report):\n${top.map(([, r]) => `- ${r.name} (${r.count}x)${r.fix ? `: last closed by ${r.fix}` : ""}`).join("\n")}`
  : "";

const packPath = join(script, "..", "templates", "packet-rules.txt");
if (!existsSync(packPath)) die(`no pack rules at ${packPath}`);
const pack = read(packPath, "pack rules");

const projPath = args["project-rules"] ?? join(repo, "docs", "agents", "packet-rules.md");
const proj = existsSync(projPath) ? read(projPath, "project rules") : "none";
const task = read(args.task, "task");
if (!/^\s*(?:#+\s*)?(?:\*\*)?ORACLE\b/m.test(task)) die(`no ORACLE section in ${args.task}: add a line starting "ORACLE" that says what right looks like (today's behaviour per input shape, the input shapes of a guard, one observable scenario, the claims to run, or "ORACLE: none" with the reason)`);

const ref = args.ref;
const taskId = args["task-id"] ?? "T1";
if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(taskId)) die(`--task-id must be letters, digits, ".", "_" or "-": ${taskId}`);
const BANDS = ["easy", "medium", "hard", "critical"];
const LENSES = { // order here is the order rule 6 lists them in
  "standards+spec": "standards + spec (the default lens, both axes)",
  "blast-radius": "blast radius (for each safety fact, the step you proved it to, or unproven)",
  "interrogate": "interrogate (adversaries on the `interrogate reviewers` role; put its Findings and Dropped lists in the file)",
};
const BODIES = { // each lens's body, under {wt}/.agents/skills/code-review/references/
  "standards+spec": ["standards + spec", "matt/code-review/code-review.md"],
  "blast-radius": ["blast radius", "pstack/blast-radius/blast-radius.md"],
  "interrogate": ["interrogate", "pstack/interrogate/interrogate.md"],
};
const KINDS = ["code", "assessment"];
const CHANGES = ["behaviour", "refactor"];
const band = args.band;
if (band !== undefined && !BANDS.includes(band)) die(`--band must be one of ${BANDS.join(", ")}: ${band}`);
const kind = args.kind ?? "code";
if (!KINDS.includes(kind)) die(`--kind must be one of ${KINDS.join(", ")}: ${kind}`);
const change = args.change ?? "behaviour";
if (!CHANGES.includes(change)) die(`--change must be one of ${CHANGES.join(", ")}: ${change}`);
const TOP = ["hard", "critical"];
const fixRole = args.role === "fix";
const oneLoop = fixRole; // one class-aimed loop, not the band's full lens set
const ROLES = {
  implementer: `DELEGATE by size. The TASK line says "small change: you edit" or "delegate". Small change:
   edit it yourself, no worker. Delegate: if your harness has child agents, a worker writes the red
   test then the fix, a fresh reviewer reads each round (at most 3 review->fix loops), and a scout
   runs only when the scope is unclear. Pass agent names only, never a model. Without child agents,
   do the steps yourself in that order. Load your harness's subagent policy first, if the PROJECT
   RULES name one.`,
  takeover: `TAKEOVER: earlier attempts at this task failed; the TASK block lists them, their reviews
   and the failure pattern. Do the work yourself, with no worker or scout; your self-review (rule 6)
   still starts its children. Load your harness's subagent policy first, if the PROJECT RULES name
   one.`,
  fix: `FIX BUILDER: another builder built this task and L0's review returned act-on findings; the
   TASK block lists them with their classes and the review file, and you now own every fix round
   of this task. Make every code and prose edit yourself. When the PROJECT RULES name a helper
   route, the menial runs go there: targeted tests, the mutant run, site sweeps and your
   self-review's child (rule 6); otherwise run them yourself. Load your harness's subagent policy
   first, if the PROJECT RULES name one.`,
};
const role = args.role ?? "implementer";
if (!(role in ROLES)) die(`--role must be one of ${Object.keys(ROLES).join(", ")}: ${role}`);

// L1's agent id, so its builder can ask it a question and report to it through the adapter. No
// environment fallback: this process runs as the packet's builder or as L0, never as L1.
const l1Id = args["l1-id"] ?? "";
if (l1Id && !/^[A-Za-z0-9][A-Za-z0-9._:-]*$/.test(l1Id)) die(`--l1-id must be an agent id: ${l1Id}`);
// The task's ARCHITECTURE section: from its label line to the next heading or capitalised label.
function architectureOf(text) {
  const lines = text.split("\n");
  const label = /^\s*(?:#+\s*)?(?:\*\*)?ARCHITECTURE\b/;
  const at = lines.findIndex((l) => label.test(l));
  if (at < 0) return null;
  const rest = lines.slice(at + 1);
  const end = rest.findIndex((l) => /^\s*#/.test(l) || /^\s*(?:\*\*)?[A-Z][A-Z' ]{3,}\b(?![a-z])/.test(l));
  return [lines[at], ...(end < 0 ? rest : rest.slice(0, end))].join("\n");
}
if (TOP.includes(band)) {
  const arch = architectureOf(task);
  const fix = `add a line starting "ARCHITECTURE" naming each module the task adds or changes and its deletion-test result, or "ARCHITECTURE: none" with the reason`;
  if (arch === null) die(`no ARCHITECTURE section in ${args.task} (band ${band}): ${fix}`);
  const none = /^\s*(?:#+\s*)?(?:\*\*)?ARCHITECTURE(?:\*\*)?\s*:?\s*none\b\W*\S/i.test(arch);
  const names = /`[^`\s][^`]*`|[\w.-]+\/[\w./-]+|\b\w+\.(?:py|ts|tsx|js|mjs|go|rs|rb|java|kt|cs|md)\b/.test(arch);
  if (!none && !(names && /deletion[ -]test/i.test(arch))) die(`the ARCHITECTURE section in ${args.task} names no module (a backticked name or a path) or no deletion-test result: ${fix}`);
}

// Lenses the band requires, from workflow.md's "Self-review lenses" line.
function lensesFor(band) {
  const chosen = new Set(["standards+spec"]);
  if (band === undefined) return chosen;
  const wfPath = join(repo, "docs", "agents", "workflow.md");
  const line = existsSync(wfPath) && read(wfPath, "workflow").split("\n").find((l) => /^\s*-\s*Self-review lenses:/.test(l));
  if (!line) { console.error(`mkpacket: no "Self-review lenses" line in ${wfPath}; self-review is standards+spec only`); return chosen; }
  const rest = line.replace(/^\s*-\s*Self-review lenses:/, "");
  const ticked = rest.match(/`([^`]*)`/); // the value is the first backticked span; anything after it is a note
  const value = (ticked ? ticked[1] : rest.replace(/<!--.*?-->/g, "")).trim();
  for (const clause of value.split(";").map((c) => c.trim()).filter(Boolean)) {
    const m = clause.match(/^(\S+)\s+(always|at\s+(.+))$/);
    if (!m) die(`bad clause in "Self-review lenses": ${clause}`);
    const [, lens, when, list] = m;
    if (!(lens in LENSES)) die(`unknown lens in "Self-review lenses": ${lens} (known: ${Object.keys(LENSES).join(", ")})`);
    const bands = when === "always" ? BANDS : list.split(/\s*,\s*|\s+and\s+/).map((b) => b.trim());
    for (const b of bands) if (!BANDS.includes(b)) die(`unknown band in "Self-review lenses": ${b}`);
    if (bands.includes(band)) chosen.add(lens);
  }
  return chosen;
}
// The project's lens check, from workflow.md's "Lens check" line, filled for this build.
function wfLine(name) {
  const wfPath = join(repo, "docs", "agents", "workflow.md");
  if (!existsSync(wfPath)) return null;
  const line = read(wfPath, "workflow").split("\n").find((l) => new RegExp(`^\\s*-\\s*${name}:`).test(l));
  return line ? line.replace(new RegExp(`^\\s*-\\s*${name}:`), "").trim() : null;
}
// A command setting: its first backticked span, or null when the line is absent, empty or "none".
function wfCommand(name) {
  const rest = wfLine(name);
  if (!rest) return null;
  const cmd = (rest.match(/`([^`]+)`/)?.[1] ?? rest.replace(/<!--.*?-->/g, "")).trim();
  return !cmd || /^none\b/i.test(cmd) ? null : cmd;
}
// The project's self-review loop cap for a band, from the "Self-review loop cap:" text of workflow.md
// ("easy 0 (...), medium 1, hard and critical 3"); parentheses are notes. Absent or silent for the
// band: the pack default (easy and medium 1, hard and critical 3). Without --band: the default of 1.
function loopCap(b) {
  const dflt = b === "hard" || b === "critical" ? 3 : 1;
  if (b === undefined) return dflt;
  const wfPath = join(repo, "docs", "agents", "workflow.md");
  if (!existsSync(wfPath)) return dflt;
  const text = read(wfPath, "workflow").split("\n").map((l) => l.match(/Self-review loop cap:(.*)$/)?.[1]).find((x) => x !== undefined);
  if (text === undefined) return dflt;
  const flat = text.replace(/\([^)]*\)/g, " ");
  const B = "(?:easy|medium|hard|critical)";
  for (const m of flat.matchAll(new RegExp(`(${B}(?:\\s*(?:,|and)\\s*${B})*)\\s+(\\d+)\\b`, "g"))) {
    if (m[1].split(/\s*(?:,|and)\s*/).includes(b)) return Number(m[2]);
  }
  return dflt;
}
function lensCheck() {
  const why = "none (this project names no lens check)";
  if (band === undefined) return "none (packet built without --band)";
  const wfPath = join(repo, "docs", "agents", "workflow.md");
  const line = existsSync(wfPath) && read(wfPath, "workflow").split("\n").find((l) => /^\s*-\s*Lens check:/.test(l));
  const cmd = line && line.match(/`([^`]+)`/)?.[1].trim();
  if (!cmd) return why;
  const fill = { band, kind, wt: args.wt, repo };
  return `\`${cmd.replace(/\{(band|kind|wt|repo)\}/g, (_, k) => fill[k])}\``;
}
const noLoop = loopCap(band) === 0; // the project's loop cap for this band: 0 means no lens child at all
const lenses = oneLoop || noLoop ? new Set(["standards+spec"]) : lensesFor(band);
if (kind === "assessment" && !oneLoop && !noLoop) lenses.add("interrogate");
const required = Object.keys(LENSES).filter((k) => lenses.has(k));
const deliverables = (args.deliverables ?? "").split(",").map((d) => d.trim()).filter(Boolean).join(", ") || "none";
const PROBE = new Set(["blast-radius", "interrogate"]); // lenses the final-loop probe runs
// A fix packet's probe is aimed at the returned classes, so it does not depend on a band lens.
const probed = oneLoop || noLoop ? [] : required.filter((k) => PROBE.has(k));
const probeNone = !probed.length ? (oneLoop ? "none: this packet's loop is the class-aimed one" : "none: no lens this task requires runs as a probe")
  : !TOP.includes(band) ? `none: ${band === undefined ? "a band-less" : band === "easy" ? "an easy" : `a ${band}`} task keeps read-only lenses on every loop`
  : change === "refactor" ? "none: a refactor that keeps behaviour keeps read-only lenses on every loop"
  : null;

// The project's "## Architecture rules" section, lifted out of the project rules.
const ARCH = /^## Architecture rules[^\n]*\n([\s\S]*?)(?=^## |(?![\s\S]))/m;
const packRoot = resolve(script, "..", "..", "..", ".."); // <root>/.agents/skills/rigor/scripts
const expand = (text) => expandInline(text, [repo, resolve(args.wt), packRoot], die);
const archRaw = proj.match(ARCH)?.[1].trim() ?? null;
const archRules = archRaw === null ? null : expand(archRaw);
const projBody = archRules === null ? proj : proj.replace(ARCH, "## Architecture rules\n\nInlined above as ARCHITECTURE RULES.\n\n");

const fixLoop = "Loop 1 is this packet's one loop: standards + spec over the fix commits, aimed at the returned classes the TASK block names, sweeping the whole task range for every site or input shape of each. No other lens runs, and there is no second loop: fix what it finds in the same round or list it under `## Open at cap`.";
// Whether the mutant table is due, and what it covers (CHAIN.md step 4.4, self-review method).
const oracleSection = task.match(/^\s*(?:#+\s*)?(?:\*\*)?ORACLE\b[^\n]*/m)?.[0] ?? "";
const mutants = /^\s*(?:#+\s*)?(?:\*\*)?ORACLE(?:\*\*)?\s*:?\s*none\b/i.test(oracleSection) && change !== "refactor"
  ? "none (the task's ORACLE is none: no rule and no ORACLE row to mutate)"
  : change === "refactor"
    ? "required, one per moved guard (a refactor task): a `## Mutants` table in the self-review file, one row per guard whose condition or branch moves"
    : "required, one per moved or new rule and one per ORACLE row (a behaviour task, at every band): a `## Mutants` table in the self-review file";
// A command setting may name this build's worktree or repo; the packet fills both.
const fillCmd = (cmd) => cmd === null ? null : cmd.replace(/\{(wt|repo|band|kind)\}/g, (_, k) => ({ wt: args.wt, repo, band: args.band ?? "", kind: args.kind ?? "code" })[k]);
const preRun = fillCmd(wfCommand("Pre-run command"));
const docsClaim = fillCmd(wfCommand("Docs-claim command"));
const slug = args.slug;
const vars = {
  wt: args.wt,
  base: args.base,
  branch: args.branch,
  slug,
  ref: ref ?? "",
  ticket: ref ?? slug,
  task: taskId.toLowerCase(),
  commit_subject: "",
  commit_trailer: "",
  delegate: ROLES[role],
  l1: l1Id || "none: this packet was built without L1's agent id, so ask at the report",
  packet: resolve(args.out),
  rigor: resolve(script, ".."), // the rigor skill this packet was built from, so an older worktree's copy is never used
  lens_check: lensCheck(),
  lenses: required.map((k) => LENSES[k]).join("; "),
  loop: fixRole ? fixLoop : "Loop 1 runs every lens over the whole range; each later loop reviews only the fix commits since the previous loop.",
  mutants: fixRole ? `one per condition or branch of each returned class's rule, and the ORACLE rows it touches (${mutants})` : mutants,
  pre_run: preRun
    ? `\`${preRun}\` (workflow.md → Pre-run command)`
    : "none (workflow.md names no Pre-run command)",
  docs_claim: docsClaim ? `\`${docsClaim}\`` : "none (workflow.md names no Docs-claim command)",
  lens_briefs: required.map((k) => {
    const [name, body] = BODIES[k];
    return `   - Lens: ${name}. Read ${args.wt}/.agents/skills/code-review/references/${body} in full first, then review ${args.base}..HEAD in ${args.wt} and every deliverable the task names: ${deliverables}. Read-only: edit nothing, run nothing that writes.`;
  }).join("\n"),
  probe: oneLoop
    ? `one probe child on this round's delta, targeted on the returned classes: start it with the file lens-brief.mjs --fix-round writes (one --class per class the TASK block names), within the probe limits in templates/self-review.txt.`
    : probeNone ?? `one probe child, once, on the final loop only (the read-only lenses came back with an empty act-on list), started with the file lens-brief.mjs --probe writes (this brief verbatim plus the ORACLE, the ARCHITECTURE RULES and the PROJECT RULES on tests in isolation):
   - Probe, final loop, once. ${probed.map((k) => `Lens: ${BODIES[k][0]}.`).join(" ")} Read ${probed.map((k) => `${args.wt}/.agents/skills/code-review/references/${BODIES[k][1]}`).join(" and ")} in full first, then attack HEAD (range ${args.base}..HEAD, deliverables: ${deliverables}) in a throwaway copy under ${args.wt}/tmp/probe/; never edit ${args.wt}. Run every attack yourself and report each finding with its command and output; a finding with no run is "unproven". Limits: 15 minutes of attacks; at most 5 attacks, picked from the ORACLE rows by risk; a mutant table only if the ORACLE asks for one; targeted test files by path only, never the whole suite or a runner call without a test path; foreground commands under \`timeout\`, no \`sleep\` polling; one container pair, removed before you report. Budget: 25 minutes wall time in all; past 20 minutes, stop and report what ran, listing the rest as "not run". Never ask to be resumed.`,
};
if (noLoop) { // the project's loop cap for this band is 0: no lens loop, no probe, no mutants
  vars.loop = "LOOP CAP 0: the project's loop cap for this band is 0, so there is no lens loop. Start no lens child, no probe and no lens check, and skip the lens-brief and lens-read steps below. Run your own checks (the tests red then green, lint, type), write the self-review file with its Loops section reading `none (loop cap 0)`, and report.";
  vars.lens_briefs = "   none (loop cap 0)";
  vars.probe = "none (loop cap 0)";
  vars.lens_check = "none (loop cap 0)";
  vars.mutants = "none (the project's loop cap for this band is 0: no mutants)";
}
if (ref && /^\d+$/.test(ref)) { // tracker issue
  vars.ticket = ref;
  vars.commit_subject = `\`<type>(<scope>): <imperative> #${ref}\``;
  vars.commit_trailer = `\`Refs #${ref}\``;
} else if (ref) { // unit id: no issue to reference
  vars.ticket = ref.toLowerCase();
  vars.commit_subject = `\`<type>(<scope>): <imperative> (${slug} ${ref})\``;
  vars.commit_trailer = `\`Refs ${slug} ${ref}\``;
} else {
  vars.commit_subject = "`<type>(<scope>): <imperative>`";
  vars.commit_trailer = "no trailer";
}

vars.briefs = `${args.wt}/tmp/lens-briefs-${vars.ticket}-${vars.task}`;
vars.cr = `${args.wt}/tmp/cr-${vars.ticket}-${vars.task}.md`;
vars.findings = `${args.wt}/tmp/findings-${vars.ticket}-${vars.task}.tsv`;

const sub = (text) => text.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? vars[k] : m));

let body = sub(task);
if (args.findings) {
  if (!fixRole) die("--findings goes with --role fix");
  const open = spawnSync(process.execPath, [join(script, "findings.mjs"), "open", args.findings], { encoding: "utf8" });
  if (open.status !== 0) die(`findings.mjs open ${args.findings} failed: ${(open.stderr || "").trim()}`);
  body += `\n\nOPEN FINDINGS (verbatim from ${args.findings}, the task's findings file; fix each, and the review answers each id again):\n${open.stdout.trimEnd()}`;
}
const archBlock = archRules === null
  ? "none in the project rules: the ARCHITECTURE block items in rule 6 are the checklist."
  : `the project's checklist, inlined here so no other file is needed for it; a file it names is background reading, not a precondition:\n${sub(archRules)}`;
const out = `${body}\n\nARCHITECTURE RULES (binding): ${archBlock}\n\nSTANDING ORDERS (binding):\n${sub(prefs)}${classBlock}\n\nRULES:\n${sub(pack)}\n\nPROJECT RULES:\n${sub(projBody)}`;

const left = [...out.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).filter((k) => k in vars);
if (left.length) die(`unreplaced placeholder(s) in ${args.out}: ${[...new Set(left)].map((k) => `{${k}}`).join(", ")}`);

writeFileSync(args.out, out);
console.log(`${args.out}: ${body.length} task chars, ${out.length} total chars`);
