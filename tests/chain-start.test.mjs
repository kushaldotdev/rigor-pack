// Tests for the chain start card and chain-section.mjs. Run: node --test tests/*.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const rigor = (rel) => fileURLToPath(new URL(`../.agents/skills/rigor/${rel}`, import.meta.url));
const section = (...args) => spawnSync(process.execPath, [rigor("scripts/chain-section.mjs"), ...args], { encoding: "utf8" });
const chain = readFileSync(rigor("CHAIN.md"), "utf8");
const card = readFileSync(rigor("CHAIN-START.md"), "utf8");

test("the start card stays small, names no tool or model, and CHAIN.md sends L0 to it first", () => {
  assert.ok(card.length <= 10000, `card is ${card.length} bytes (about 2.5k tokens)`);
  assert.doesNotMatch(card, /paseo|kalgo|\b(gpt|deepseek|sonnet|opus|glm|codex)\b/i);
  assert.match(chain, /\*\*Start from \[CHAIN-START\.md\]\(CHAIN-START\.md\), never from this whole file\.\*\*/);
});

test("every section and step the card points at exists in CHAIN.md", () => {
  const headings = [...chain.matchAll(/^## (.+)$/gm)].map((m) => m[1]);
  for (const [, name] of card.matchAll(/`([A-Z][A-Za-z' ]+)`(?: \d| →)/g)) {
    assert.ok(headings.some((h) => h.startsWith(name)) || /^(Planner|Plan review|Waiting|L0's tick)$/.test(name), `unknown section ${name}`);
  }
  for (const step of ["1", "4.1", "4.2", "4.3", "4.4", "4.5", "5", "6"]) {
    assert.equal(section("The loop for one ticket", step).status, 0, step);
  }
});

test("chain-section prints one ## section, whole, and stops at the next heading", () => {
  const r = section("Lanes");
  assert.equal(r.status, 0);
  assert.match(r.stdout, /^## Lanes\n/);
  assert.match(r.stdout, /Closing a session closes only its own lane/);
  assert.doesNotMatch(r.stdout, /## Git recipes/);
});

test("chain-section prints a step or a sub-step with what is nested under it", () => {
  const four = section("The loop for one ticket", "4").stdout;
  assert.match(four, /^4\. \*\*Per task, parallel by default\.\*\*/);
  assert.match(four, /\n   6\. Small leftovers/);
  assert.doesNotMatch(four, /\n5\. \*\*Land/);
  const review = section("The loop for one ticket", "4.3").stdout;
  assert.match(review, /^   3\. \*\*Review\*\*/);
  assert.match(review, /Repro before a delta review/);
  assert.doesNotMatch(review, /Attempts and the ladder/);
});

test("chain-section exits 1 on an unknown section or step and 2 on misuse", () => {
  assert.equal(section("No such heading").status, 1);
  assert.equal(section("Lanes", "9").status, 1);
  assert.equal(section("The loop for one ticket", "4.9").status, 1);
  assert.equal(section().status, 2);
  assert.equal(section("Lanes", "x").status, 2);
});

test("chain-section ignores a heading inside a code fence", () => {
  const r = section("Templates");
  assert.equal(r.status, 0);
  assert.match(r.stdout, /## Fixed/);
  assert.match(r.stdout, /## Commits/);
  assert.doesNotMatch(r.stdout, /The builder packet/);
});

test("CHAIN.md names the project's gate for the proof steps and the review preparation, harness-neutrally", () => {
  const check = section("The loop for one ticket", "4.2").stdout;
  assert.match(check, /Where workflow\.md names a gate that runs these, records the self-review's findings rows and prints one digest, L0 reads the digest instead of rerunning them/);
  const review = section("The loop for one ticket", "4.3").stdout;
  assert.match(review, /Where workflow\.md names a gate that prepares or launches reviews, it runs the round cap, fills the briefs[\s\S]*?L0 reads the availability record and hands the gate the result, launches any fallback reviewer itself, and rules on the digest/);
  assert.match(review, /a gate that prepares the briefs does it/);
  assert.doesNotMatch(chain, /paseo|kalgo/i);
});
