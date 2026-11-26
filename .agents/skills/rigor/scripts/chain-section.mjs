#!/usr/bin/env node
// Print one section of CHAIN.md, so a chain's L0 opens the rule text it needs instead of the whole file.
//   node chain-section.mjs "<heading>" [<step>] [--file <CHAIN.md>]
// <heading> is the start of a `## ` heading ("The delegation adapter", "Session start", "Lanes").
// <step> (only for a heading whose body is a numbered list, "The loop for one ticket") is `N` or `N.M`: step N, or
// its sub-step M, printed with everything nested under it.
// Exit 0 printing the section, 1 when nothing matches, 2 on misuse.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const die = (m, code = 2) => { console.error(`chain-section: ${m}`); process.exit(code); };
const argv = process.argv.slice(2);
let file = fileURLToPath(new URL("../CHAIN.md", import.meta.url));
const pos = [];
for (let i = 0; i < argv.length; i++) {
  if (argv[i] === "--file") { file = argv[++i] ?? die("--file needs a value"); continue; }
  pos.push(argv[i]);
}
const [heading, step, extra] = pos;
if (!heading || extra !== undefined) die('usage: chain-section.mjs "<heading>" [<step>] [--file <CHAIN.md>]');
if (step !== undefined && !/^\d+(\.\d+)?$/.test(step)) die(`step must be N or N.M: ${step}`);
const lines = readFileSync(file, "utf8").split("\n");
// A heading inside a code fence never counts.
let from = -1, to = lines.length, inFence = false;
for (let i = 0; i < lines.length; i++) {
  if (/^```/.test(lines[i])) inFence = !inFence;
  if (inFence || !/^## /.test(lines[i])) continue;
  if (from < 0 && lines[i].startsWith("## " + heading)) from = i;
  else if (from >= 0) { to = i; break; }
}
if (from < 0) die(`no section "${heading}" in ${file}`, 1);
let body = lines.slice(from, to);
if (step !== undefined) {
  const [major, minor] = step.split(".");
  const pick = (block, indent, n) => {
    const re = new RegExp(`^${" ".repeat(indent)}${n}\\. `);
    const next = new RegExp(`^${" ".repeat(indent)}\\d+\\. `);
    const a = block.findIndex((l) => re.test(l));
    if (a < 0) return null;
    let b = block.length;
    for (let i = a + 1; i < block.length; i++) if (next.test(block[i])) { b = i; break; }
    return block.slice(a, b);
  };
  let got = pick(body, 0, major);
  if (got && minor !== undefined) got = pick(got.slice(1), 3, minor);
  if (!got) die(`no step ${step} under "${heading}"`, 1);
  body = got;
}
console.log(body.join("\n").replace(/\n+$/, ""));
