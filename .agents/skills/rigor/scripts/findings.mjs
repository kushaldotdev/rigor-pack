#!/usr/bin/env node
// One findings file per task: every finding any reviewer or self-review raised, one TSV row each, so the
// next builder, the delta reviewer and the ladder all read the same rows (CHAIN.md step 4.4).
//   node findings.mjs init   <file>
//   node findings.mjs add    <file> --round <n> --source <self|review-A|review-B|fallback|delta> [--from <file>] [--sha <tip>]
//   node findings.mjs open   <file>
//   node findings.mjs next   <file> [--band <band>] [--high-risk] [--takeovers-used <n>]
//   node findings.mjs ruling <file> <id> --step <step> --reason <text>
//   node findings.mjs set    <file> <id> <ruled-nit|follow-up|rejected|fixed@<sha>>
//   node findings.mjs ledger <file> --ticket <ref> --task <T<n>> --round <n> [--fix <shape>]
//   node findings.mjs repro  <file> [--cwd <dir>] [--timeout <seconds>]
// Columns: id round source severity kind prod_defect file_line class claim evidence repro status repeat_of
//   severity blocking|should-fix|nit; kind prod|test|prose; prod_defect yes|no (does the finding show a
//   defect in production behaviour); status open|fixed@<sha>|ruled-nit|follow-up|rejected (a ruling row
//   has source and status "ruling"). A cell holds no tab or newline.
// What a reviewer (or the self-review) ends with, read by `add` from stdin or --from; other lines are ignored:
//   FINDINGS: none                      (alone, when there is nothing)
//   F<TAB>severity<TAB>kind<TAB>prod_defect<TAB>file_line<TAB>class<TAB>claim<TAB>evidence<TAB>repro
//   D<TAB><open id><TAB>fixed|not-fixed<TAB>evidence        (a delta review: one per open id)
// add exits 1, writing nothing, on a malformed row, a missing kind or prod_defect, a blocking or should-fix
// prod or test row with no repro, a kind that contradicts prod_defect (prod needs yes, prose needs no; a test
// row with yes is re-kinded prod; a prod row with no is accepted only at severity nit, and `next` treats it as a nit), a D row naming no open id, or an input with no F or D row and no "FINDINGS:
// none" line; and, in a delta round, when an open id gets no D row. `fixed` closes a row as fixed@<--sha>
// (--sha required then). `not-fixed` is the only thing that sets repeat_of: it adds a new row on the same
// claim with repeat_of=<id>, and `open` then shows only the newest row of the chain. Anything else a delta
// reviewer finds is a new row without repeat_of, a sibling at a new site included.
// next prints one line per open finding, "<id> <kind> <step>", the ladder step from CHAIN.md step 4.4, by the
// finding's number of repeat_of ancestors (d): prose: fold; test: d0 builder, d1 fix-builder, d2+ accept-leftover;
// prod (prod_defect yes; a prod nit with no folds like prose): d0 builder (fix-builder when --high-risk and --band hard or critical), d1 fix-builder, d2
// fix-builder-structural, d3 takeover, d4+ park; with --takeovers-used 1 or more a takeover step reads park.
// A ruling row for the id overrides the step it names. `ruling` appends one: --step is builder, fix-builder,
// fix-builder-structural, takeover, accept-leftover, fold or park; --reason is required.
// ledger prints "- <class> | <ref> <task> r<round> | <fix shape>" for the blocking and should-fix rows of
// a round (the class ledger line mkpacket reads; the shape is "?" without --fix).
// repro runs each open row's repro command (bash -c, under timeout, in --cwd) and prints "<id> fixed" when it
// exits 0 and "<id> still-failing" otherwise, with the last lines of output; exit 1 if any is still failing.
// Exits: 0 ok, 1 findings or content problem, 2 misuse.
import { readFileSync, writeFileSync, existsSync, appendFileSync } from "node:fs";
import { spawnSync } from "node:child_process";

const COLS = ["id", "round", "source", "severity", "kind", "prod_defect", "file_line", "class", "claim", "evidence", "repro", "status", "repeat_of"];
const SOURCES = ["self", "review-A", "review-B", "fallback", "delta"];
const SEVERITY = ["blocking", "should-fix", "nit"];
const KINDS = ["prod", "test", "prose"];
const STEPS = ["builder", "fix-builder", "fix-builder-structural", "takeover", "accept-leftover", "fold", "park"];
const die = (m, code = 2) => { console.error(`findings: ${m}`); process.exit(code); };

function read(file) {
  if (!existsSync(file)) die(`no such file: ${file}`);
  const lines = readFileSync(file, "utf8").split("\n").filter((l) => l !== "");
  if (lines[0] !== COLS.join("\t")) die(`${file}: not a findings file (header is not ${COLS.join(" ")})`);
  return lines.slice(1).map((l) => Object.fromEntries(COLS.map((c, i) => [c, l.split("\t")[i] ?? ""])));
}
const write = (file, rows) => writeFileSync(file, [COLS.join("\t"), ...rows.map((r) => COLS.map((c) => r[c]).join("\t"))].join("\n") + "\n");
const real = (rows) => rows.filter((r) => r.source !== "ruling");
const isOpen = (r) => r.status === "open";
// The open rows a builder still owes: an open row a later open row repeats is history.
function heads(rows) {
  const repeated = new Set(real(rows).filter(isOpen).map((r) => r.repeat_of).filter(Boolean));
  return real(rows).filter((r) => isOpen(r) && !repeated.has(r.id));
}
const depth = (rows, row) => { let d = 0; for (let r = row; r.repeat_of; d++) r = rows.find((x) => x.id === r.repeat_of) ?? { repeat_of: "" }; return d; };
const nextId = (rows) => `f${Math.max(0, ...real(rows).map((r) => Number(r.id.slice(1)) || 0)) + 1}`;
const nextRuleId = (rows) => `L${rows.filter((r) => r.source === "ruling").length + 1}`;

function flags(argv, known, bool = []) {
  const out = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith("--")) { out._.push(a); continue; }
    const k = a.slice(2);
    if (bool.includes(k)) { out[k] = true; continue; }
    if (!known.includes(k)) die(`unknown option ${a}`);
    const v = argv[i + 1];
    if (v === undefined || v.startsWith("--")) die(`${a} needs a value`);
    out[k] = v; i++;
  }
  return out;
}

const [cmd, ...rest] = process.argv.slice(2);
const cell = (v) => String(v ?? "").replace(/[\t\r\n]+/g, " ").trim();

if (cmd === "init") {
  const [file] = flags(rest, [])._;
  if (!file) die("init <file>");
  if (existsSync(file)) die(`${file} exists; init never overwrites`);
  writeFileSync(file, COLS.join("\t") + "\n");
  console.log(file);
} else if (cmd === "add") {
  const f = flags(rest, ["round", "source", "from", "sha"]);
  const [file] = f._;
  if (!file || !f.round || !f.source) die("add <file> --round <n> --source <source> [--from <file>] [--sha <tip>]");
  if (!SOURCES.includes(f.source)) die(`--source must be one of ${SOURCES.join(", ")}`);
  if (!/^[1-9][0-9]*$/.test(f.round)) die("--round must be a whole number from 1");
  const rows = read(file);
  const input = readFileSync(f.from ?? 0, "utf8").split("\n");
  const bad = [];
  const news = [];
  const answers = new Map();
  let none = false;
  input.forEach((line, i) => {
    const at = `line ${i + 1}`;
    if (/^FINDINGS:\s*none\s*$/i.test(line)) { none = true; return; }
    const c = line.replace(/\r$/, "").split("\t");
    if (c[0] === "F") {
      if (c.length !== 9) return bad.push(`${at}: an F row has 9 tab-separated cells, this has ${c.length}`);
      let [, severity, kind, prod_defect, file_line, cls, claim, evidence, repro] = c.map(cell);
      if (!SEVERITY.includes(severity)) return bad.push(`${at}: severity must be ${SEVERITY.join("|")}: "${severity}"`);
      if (!KINDS.includes(kind)) return bad.push(`${at}: kind is missing or not ${KINDS.join("|")}: "${kind}"`);
      if (!["yes", "no"].includes(prod_defect)) return bad.push(`${at}: prod_defect is missing or not yes|no: "${prod_defect}"`);
      // Fallback reviewers write a production nit that is no defect as prod/no; that is accepted at nit and nowhere above it.
      if (kind === "prod" && prod_defect !== "yes" && severity !== "nit") return bad.push(`${at}: a prod finding has prod_defect yes (only a nit may say no)`);
      if (kind === "prose" && prod_defect !== "no") return bad.push(`${at}: a prose finding has prod_defect no`);
      if (kind === "test" && prod_defect === "yes") kind = "prod"; // a test that exposes a real defect is a prod finding
      if (!file_line || !cls || !claim || !evidence) return bad.push(`${at}: file_line, class, claim and evidence are required`);
      if (severity !== "nit" && kind !== "prose" && !repro) return bad.push(`${at}: a ${severity} ${kind} finding needs a repro command`);
      news.push({ round: f.round, source: f.source, severity, kind, prod_defect, file_line, class: cls, claim, evidence, repro, status: "open", repeat_of: "" });
    } else if (c[0] === "D") {
      if (c.length !== 4) return bad.push(`${at}: a D row has 4 tab-separated cells, this has ${c.length}`);
      const [, id, verdict, evidence] = c.map(cell);
      if (!["fixed", "not-fixed"].includes(verdict)) return bad.push(`${at}: answer fixed or not-fixed: "${verdict}"`);
      if (!evidence) return bad.push(`${at}: ${id} needs evidence`);
      if (!heads(rows).some((r) => r.id === id)) return bad.push(`${at}: ${id} is not an open id`);
      if (answers.has(id)) return bad.push(`${at}: ${id} answered twice`);
      answers.set(id, { verdict, evidence });
    }
  });
  if (!news.length && !answers.size && !none && !bad.length) bad.push("no F or D row and no 'FINDINGS: none' line: the reviewer ended with free text");
  if (f.source === "delta") for (const r of heads(rows)) if (!answers.has(r.id)) bad.push(`open id ${r.id} has no D row`);
  if ([...answers.values()].some((a) => a.verdict === "fixed") && !f.sha) bad.push("--sha <tip> is required when a D row says fixed");
  if (bad.length) { for (const b of bad) console.error(`findings: ${b}`); process.exit(1); }
  for (const [id, a] of answers) {
    const old = rows.find((r) => r.id === id);
    if (a.verdict === "fixed") { old.status = `fixed@${f.sha}`; continue; }
    news.push({ ...old, round: f.round, source: f.source, evidence: a.evidence, status: "open", repeat_of: id });
  }
  for (const r of news) { r.id = nextId(rows); rows.push(r); }
  write(file, rows);
  console.log(`added ${news.length}, closed ${[...answers.values()].filter((a) => a.verdict === "fixed").length}: ${news.map((r) => r.id).join(" ") || "-"}`);
} else if (cmd === "open") {
  const [file] = flags(rest, [])._;
  if (!file) die("open <file>");
  const open = heads(read(file));
  console.log(COLS.join("\t"));
  for (const r of open) console.log(COLS.map((c) => r[c]).join("\t"));
} else if (cmd === "next") {
  const f = flags(rest, ["band", "takeovers-used"], ["high-risk"]);
  const [file] = f._;
  if (!file) die("next <file> [--band <band>] [--high-risk] [--takeovers-used <n>]");
  const rows = read(file);
  const hard = ["hard", "critical"].includes(f.band) && f["high-risk"];
  const used = Number(f["takeovers-used"] ?? 0);
  for (const r of heads(rows)) {
    const d = depth(rows, r);
    let step;
    if (r.kind === "prose" || (r.kind === "prod" && r.prod_defect === "no")) step = "fold"; // a prod nit with no defect is a nit
    else if (r.kind === "test") step = ["builder", "fix-builder"][d] ?? "accept-leftover";
    else step = [hard ? "fix-builder" : "builder", "fix-builder", "fix-builder-structural", "takeover"][d] ?? "park";
    if (step === "takeover" && used >= 1) step = "park";
    const ruled = rows.filter((x) => x.source === "ruling" && x.claim === r.id).at(-1);
    console.log(`${r.id} ${r.kind} ${ruled ? ruled.class : step}`);
  }
} else if (cmd === "ruling") {
  const f = flags(rest, ["step", "reason"]);
  const [file, id] = f._;
  if (!file || !id || !f.step || !f.reason) die("ruling <file> <id> --step <step> --reason <text>");
  if (!STEPS.includes(f.step)) die(`--step must be one of ${STEPS.join(", ")}`);
  const rows = read(file);
  if (!real(rows).some((r) => r.id === id)) die(`no finding ${id} in ${file}`, 1);
  const L = nextRuleId(rows);
  appendFileSync(file, [L, "-", "ruling", "-", "-", "-", "-", f.step, id, cell(f.reason), "-", "ruling", "-"].join("\t") + "\n");
  console.log(`${L} ${id} -> ${f.step}`);
} else if (cmd === "set") {
  const [file, id, status] = flags(rest, [])._;
  if (!file || !id || !status) die("set <file> <id> <ruled-nit|follow-up|rejected|fixed@<sha>>");
  if (!/^(ruled-nit|follow-up|rejected|fixed@\S+)$/.test(status)) die(`status must be ruled-nit, follow-up, rejected or fixed@<sha>: ${status}`);
  const rows = read(file);
  const row = real(rows).find((r) => r.id === id);
  if (!row) die(`no finding ${id} in ${file}`, 1);
  row.status = status;
  write(file, rows);
  console.log(`${id} ${status}`);
} else if (cmd === "ledger") {
  const f = flags(rest, ["ticket", "task", "round", "fix"]);
  const [file] = f._;
  if (!file || !f.ticket || !f.task || !f.round) die("ledger <file> --ticket <ref> --task <T<n>> --round <n> [--fix <shape>]");
  for (const r of real(read(file)).filter((x) => x.round === f.round && x.severity !== "nit"))
    console.log(`- ${r.class} | ${f.ticket} ${f.task} r${f.round} | ${f.fix ?? "?"}`);
} else if (cmd === "repro") {
  const f = flags(rest, ["cwd", "timeout"]);
  const [file] = f._;
  if (!file) die("repro <file> [--cwd <dir>] [--timeout <seconds>]");
  const secs = String(f.timeout ?? 600);
  if (!/^[1-9][0-9]*$/.test(secs)) die("--timeout must be whole seconds");
  let failing = 0;
  for (const r of heads(read(file)).filter((x) => x.repro && x.repro !== "-")) {
    const p = spawnSync("timeout", [secs, "bash", "-c", r.repro], { cwd: f.cwd ?? process.cwd(), encoding: "utf8" });
    if (p.status === 0) { console.log(`${r.id} fixed`); continue; }
    failing++;
    const tail = `${p.stdout ?? ""}${p.stderr ?? ""}`.trim().split("\n").slice(-6).join("\n");
    console.log(`${r.id} still-failing (exit ${p.status === 124 ? "124, timeout" : p.status})${tail ? `\n${tail}` : ""}`);
  }
  process.exit(failing ? 1 : 0);
} else {
  die("usage: findings.mjs init|add|open|next|ruling|set|ledger|repro <file> ... (header of this script)");
}
