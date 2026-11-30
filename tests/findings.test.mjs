// Tests for findings.mjs. Run: node --test tests/*.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const script = fileURLToPath(new URL("../.agents/skills/rigor/scripts/findings.mjs", import.meta.url));
const run = (args, input) => spawnSync(process.execPath, [script, ...args], { encoding: "utf8", input });
const F = (sev, kind, pd, cls = "guard-gap", repro = "false", claim = "claim") => ["F", sev, kind, pd, "a.py:3", cls, claim, "ran it", repro].join("\t");
const fresh = () => {
  const file = join(mkdtempSync(join(tmpdir(), "findings-")), "f.tsv");
  assert.equal(run(["init", file]).status, 0);
  return file;
};
const add = (file, round, source, lines, extra = []) => run(["add", file, "--round", String(round), "--source", source, ...extra], lines.join("\n") + "\n");
const rows = (file) => readFileSync(file, "utf8").split("\n").filter(Boolean).slice(1).map((l) => l.split("\t"));

test("init writes the header and never overwrites", () => {
  const file = fresh();
  assert.match(readFileSync(file, "utf8"), /^id\tround\tsource\tseverity\tkind\tprod_defect\tfile_line\tclass\tclaim\tevidence\trepro\tstatus\trepeat_of\n$/);
  assert.equal(run(["init", file]).status, 2);
});

test("add accepts valid rows, numbers them, and 'FINDINGS: none' alone", () => {
  const file = fresh();
  const r = add(file, 1, "review-A", ["VERDICT: FIX", F("blocking", "prod", "yes"), F("nit", "prose", "no", "doc", "")]);
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(rows(file).map((c) => [c[0], c[3], c[4], c[11]]), [["f1", "blocking", "prod", "open"], ["f2", "nit", "prose", "open"]]);
  assert.equal(add(file, 2, "delta", ["FINDINGS: none"]).status, 1, "a delta round must answer the open ids");
  assert.equal(add(fresh(), 1, "review-B", ["FINDINGS: none"]).status, 0);
});

test("add exits 1, writing nothing, on malformed rows", () => {
  const cases = {
    "missing kind": F("blocking", "", "yes"),
    "missing prod_defect": F("blocking", "prod", ""),
    "prod with no": F("blocking", "prod", "no"),
    "prose with yes": F("nit", "prose", "yes"),
    "blocking prod, no repro": F("blocking", "prod", "yes", "c", ""),
    "should-fix test, no repro": F("should-fix", "test", "no", "c", ""),
    "short row": "F\tblocking\tprod",
    "bad severity": F("major", "prod", "yes"),
  };
  for (const [name, line] of Object.entries(cases)) {
    const file = fresh();
    const r = add(file, 1, "review-A", [line]);
    assert.equal(r.status, 1, name);
    assert.equal(rows(file).length, 0, `${name}: nothing written`);
  }
  assert.equal(add(fresh(), 1, "review-A", ["just prose, no rows"]).status, 1, "free text");
  assert.equal(add(fresh(), 1, "nobody", ["FINDINGS: none"]).status, 2, "bad source");
});

test("a prod row with prod_defect no is accepted only as a nit, and the ladder folds it like a nit", () => {
  const file = fresh();
  assert.equal(add(file, 1, "fallback", [F("nit", "prod", "no", "naming", "")]).status, 0);
  assert.deepEqual(rows(file).map((c) => [c[3], c[4], c[5]]), [["nit", "prod", "no"]]);
  assert.deepEqual(nextOf(file), ["f1 prod fold"]);
  assert.deepEqual(nextOf(file, ["--band", "hard", "--high-risk"]), ["f1 prod fold"]);
  const stricter = fresh();
  for (const sev of ["should-fix", "blocking"]) {
    const r = add(stricter, 1, "fallback", [F(sev, "prod", "no", "naming", "true")]);
    assert.equal(r.status, 1, sev);
    assert.match(r.stderr, /only a nit may say no/);
  }
  assert.equal(rows(stricter).length, 0);
});

test("a nit test row may omit repro; a test row with prod_defect yes is re-kinded prod", () => {
  const file = fresh();
  assert.equal(add(file, 1, "self", [F("nit", "test", "no", "c", "")]).status, 0);
  assert.equal(add(file, 1, "self", [F("should-fix", "test", "yes", "c2", "pytest x")]).status, 0);
  assert.equal(rows(file)[1][4], "prod");
});

test("open prints open rows verbatim; a delta closes fixed and repeats only on not-fixed", () => {
  const file = fresh();
  add(file, 1, "review-A", [F("blocking", "prod", "yes", "c1", "true"), F("should-fix", "test", "no", "c2", "true")]);
  assert.equal(run(["open", file]).stdout.trim().split("\n").length, 3);
  const d = add(file, 2, "delta", ["D\tf1\tfixed\tgone", "D\tf2\tnot-fixed\tstill red"], ["--sha", "abc123"]);
  assert.equal(d.status, 0, d.stderr);
  const r = rows(file);
  assert.equal(r[0][11], "fixed@abc123");
  assert.equal(r[2][12], "f2", "repeat_of set by not-fixed");
  assert.equal(r[2][2], "delta");
  assert.equal(r.filter((c) => c[12] !== "").length, 1, "fixed sets no repeat_of");
  const open = run(["open", file]).stdout.trim().split("\n");
  assert.equal(open.length, 2);
  assert.match(open[1], /^f3\t2\tdelta/);
  // a new sibling found in a delta has no repeat_of
  add(file, 3, "delta", ["D\tf3\tfixed\tok", F("should-fix", "test", "no", "c2", "true", "sibling at a new site")], ["--sha", "def"]);
  assert.equal(rows(file).at(-1)[12], "");
});

test("a delta needs every open id answered, a real id, and --sha for fixed", () => {
  const file = fresh();
  add(file, 1, "review-A", [F("blocking", "prod", "yes")]);
  assert.equal(add(file, 2, "delta", ["D\tf9\tfixed\tx"], ["--sha", "a"]).status, 1);
  assert.equal(add(file, 2, "delta", ["D\tf1\tfixed\tx"]).status, 1);
  assert.equal(add(file, 2, "delta", ["D\tf1\tmaybe\tx"], ["--sha", "a"]).status, 1);
  assert.equal(add(file, 2, "delta", [F("nit", "prose", "no", "d", "")]).status, 1, "f1 unanswered");
});

const nextOf = (file, extra = []) => run(["next", file, ...extra]).stdout.trim().split("\n").filter(Boolean);
function climb(kind, pd, extra) {
  const file = fresh();
  add(file, 1, "review-A", [F("blocking", kind, pd)]);
  const steps = [nextOf(file, extra)[0].split(" ")[2]];
  for (let i = 0; i < 5; i++) {
    const open = run(["open", file]).stdout.trim().split("\n").at(-1).split("\t")[0];
    add(file, i + 2, "delta", [`D\t${open}\tnot-fixed\tstill`], []);
    steps.push(nextOf(file, extra)[0].split(" ")[2]);
  }
  return steps;
}

test("next: the ladder by kind and repeat depth", () => {
  assert.deepEqual(climb("prod", "yes"), ["builder", "fix-builder", "fix-builder-structural", "takeover", "park", "park"]);
  assert.deepEqual(climb("prod", "yes", ["--band", "hard", "--high-risk"]), ["fix-builder", "fix-builder", "fix-builder-structural", "takeover", "park", "park"]);
  assert.deepEqual(climb("prod", "yes", ["--band", "easy", "--high-risk"]).slice(0, 2), ["builder", "fix-builder"]);
  assert.deepEqual(climb("prod", "yes", ["--takeovers-used", "1"]).slice(2, 4), ["fix-builder-structural", "park"]);
  assert.deepEqual(climb("test", "no", ["--band", "hard", "--high-risk"]), ["builder", "fix-builder", "accept-leftover", "accept-leftover", "accept-leftover", "accept-leftover"]);
  assert.deepEqual(climb("prose", "no").slice(0, 2), ["fold", "fold"]);
});

test("next honours an L0 ruling, which needs a reason and a known id and step", () => {
  const file = fresh();
  add(file, 1, "review-A", [F("blocking", "prod", "yes")]);
  assert.equal(run(["ruling", file, "f1", "--step", "takeover"]).status, 2, "no reason");
  assert.equal(run(["ruling", file, "f1", "--step", "nap", "--reason", "x"]).status, 2);
  assert.equal(run(["ruling", file, "f7", "--step", "park", "--reason", "x"]).status, 1);
  assert.equal(run(["ruling", file, "f1", "--step", "fix-builder-structural", "--reason", "ruling in hand"]).status, 0);
  assert.deepEqual(nextOf(file), ["f1 prod fix-builder-structural"]);
  assert.equal(run(["open", file]).stdout.trim().split("\n").length, 2, "a ruling row is not an open finding");
  assert.equal(add(file, 2, "delta", ["D\tf1\tfixed\tok"], ["--sha", "z"]).status, 0, "rulings need no D row");
});

test("set closes a row; ledger prints act-on rows in the format mkpacket reads", () => {
  const file = fresh();
  add(file, 1, "review-A", [F("blocking", "prod", "yes", "unpinned consumer"), F("nit", "prose", "no", "doc", "")]);
  assert.equal(run(["set", file, "f2", "ruled-nit"]).status, 0);
  assert.equal(run(["set", file, "f2", "done"]).status, 2);
  assert.equal(run(["open", file]).stdout.trim().split("\n").length, 2);
  assert.equal(run(["ledger", file, "--ticket", "#453", "--task", "T1", "--round", "1"]).stdout, "- unpinned consumer | #453 T1 r1 | ?\n");
  assert.equal(run(["ledger", file, "--ticket", "#453", "--task", "T1", "--round", "1", "--fix", "swept readers"]).stdout, "- unpinned consumer | #453 T1 r1 | swept readers\n");
});

test("repro reruns each open row's command and reports fixed or still-failing", () => {
  const file = fresh();
  const dir = mkdtempSync(join(tmpdir(), "findings-cwd-"));
  writeFileSync(join(dir, "ok"), "");
  add(file, 1, "review-A", [F("blocking", "prod", "yes", "a", "test -f ok"), F("blocking", "prod", "yes", "b", "echo boom; test -f missing"), F("should-fix", "test", "no", "c", "sleep 5")]);
  const r = run(["repro", file, "--cwd", dir, "--timeout", "1"]);
  assert.equal(r.status, 1);
  assert.match(r.stdout, /^f1 fixed$/m);
  assert.match(r.stdout, /^f2 still-failing \(exit 1\)\nboom$/m);
  assert.match(r.stdout, /^f3 still-failing \(exit 124, timeout\)$/m);
  const all = fresh();
  add(all, 1, "self", [F("blocking", "prod", "yes", "a", "true")]);
  assert.equal(run(["repro", all]).status, 0);
});
