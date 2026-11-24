---
name: code-review
description: "Review changes since a fixed point: standards and spec axes, adversarial multi-model interrogation, blast radius beyond the diff, comment hygiene, and bot-review triage. Use when reviewing a branch, PR, or diff, or asked to challenge, interrogate, or find what a change could break."
---

# Code review

## Lenses

Each lens reports in its own section. No lens ranks or filters another (the same rule as the two-axis section of the base body).

| Lens | When | Body |
|---|---|---|
| standards + spec (default) | Every review | [code-review](references/matt/code-review/code-review.md) |
| interrogate | Contested design, or before shipping a nontrivial change | [interrogate](references/pstack/interrogate/interrogate.md) |
| blast radius | A small diff you don't trust; what breaks beyond it | [blast-radius](references/pstack/blast-radius/blast-radius.md) |
| comments | Before review: keep only non-obvious *why* comments | [no-comments](references/pstack/no-comments/no-comments.md) |
| bot review triage | Bugbot or an automated reviewer commented | [bugbot-triage](../rigor/references/pstack/poteto-mode/references/bugbot-triage.md) |

## Test value

Every review judges the tests the diff adds or changes by one question: does this test depend on intended behaviour, so it changes only when that behaviour changes and fails only on a regression? A test that does not is a finding on its line, in whichever of these it falls:

| Category | What to flag |
|---|---|
| The past | An assert that removed code stays gone, or a characterisation net from a refactor that already landed (`expect(legacyImport).toBeUndefined()`, `test_refactor_2024_11.py`) |
| Nothing | A test that cannot fail: `expect(mock.fetch).toHaveReturnedWith(200)` asserts the mock, a library or what the type system already guarantees |
| The implementation | Private state, call order, which helper ran, source text or AST: `expect(spy).toHaveBeenCalledBefore(validate)`, a test that greps a symbol out of a file |
| A duplicate | Restates another test's scenario with other values; keep the one that names the behaviour |
| Production code only for tests | A seam, flag, export or hook whose only caller is a test (`export function _resetForTests()`): the code goes with the test |

## Precedence

- `interrogate` keeps only findings a rerun proves, and its adversaries run on the `interrogate reviewers` role (a second model family when the harness has one, labeled "single-family" otherwise). The caller sorts the verified findings into act on, consider, noted, and dismissed with a reason.
- `no-comments` spawns a reviewer child agent. Where the harness has no child agents, apply the rules yourself. The rule it enforces is the Comments section of [poteto-mode](../rigor/references/pstack/poteto-mode/poteto-mode.md).
- "In the foreground" in the base body means: wait for every reviewer before aggregating. Running them as background children and waiting is equivalent.
- Upstream names resolve through [the name index](../rigor/references/INDEX.md). Inside a `rigor` run, [AFK.md](../rigor/AFK.md) supplies the fixed point and the spec and overrides every "ask the user" line.
