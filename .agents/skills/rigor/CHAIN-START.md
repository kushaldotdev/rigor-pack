# Chain start card

What an L0 does at session start and at every wake-up, in order. It is an index: each step names the command and, for the rule text, the CHAIN.md section to open. Never read CHAIN.md whole; print one section: `node .agents/skills/rigor/scripts/chain-section.mjs "<heading>" [<step>]`, e.g. `"The delegation adapter"` or `"The loop for one ticket" 4.2`. Every number, model and cap is in workflow.md → Chain efforts, which wins.

## Session start

1. Run the repo's **start digest** (workflow.md → Chain efforts names the command). It prints the lane handoff's open state and start prompt, the open gates rows, the session plan row, the reviewer-availability record to read, the last commits, the lane's running agents, and the models and caps. Read it once; do not open the files it summarises unless a line points you there.
2. Stop file present: reply with the resume command and nothing else (`Session start` 1).
3. Record the brief's resume answers as the `start` row (`Session start` 2; trail format: `The chain's files`). Read the brief and preferences only when the digest names a change.
4. Open tracker children against `ORDER.md` (`Session start` 3), then clean up landed tickets' leftovers (`Session start` 4).
5. Start the wait command before the first delegation (`The delegation adapter` → Waiting), and set the stop-hook role file if workflow.md names one.
6. First reply: one sentence, done and next (`Session start` 6).

## Per ticket

| Step | Open |
|---|---|
| Pick, halt check, branch | `The loop for one ticket` 1, 2, 3 |
| Plan (hard, critical; medium planner) | `The delegation adapter` → Planner, Plan review |
| Packet and brief L1 | `The loop for one ticket` 4.1, `The builder packet` |
| Builder reported | the gate's digest (see below), then 4.2 |
| Review rounds | 4.3 (who reviews, the findings file, repro before a delta) |
| Attempts and the ladder | 4.4; takeover 4.5 |
| Stage, gate, land, close | 5, 6; `Git recipes`, `Templates` |
| Quota, stalls, a lost notification | `The delegation adapter` |
| Another lane exists | `Lanes` |
| Session end, successor | `Session end`, `Self-continuing sessions` |

## At each wake-up

1. Read the notification or the gate's digest first; act on it in the same turn.
2. Run the repo's watch command when workflow.md names one; when it prints nothing, reply one line and read no activity (`The delegation adapter` → L0's tick). A keep-alive wake is a direction check: read the per-child digest, re-arm when all is well, steer or extend a child that is off course, and open a transcript only when the digest looks wrong.
3. Check the parked gates; record what you cannot fix in one move as blocked, and go on with unblocked work.
4. Start the next wait command before ending the turn. Never end a turn without one while any agent runs.

## When a builder's report arrives

The gate has already run the mechanical checks. If the repo's gate does more than the old manual list (red/green, the self-review file, the lens check, the diff stat, the next review's cap and briefs), take its digest as that work done and spend the turn on judgment only: read the changed hunks against the ORACLE and acceptance lines, rule on each finding (accept, relay the fix packet, fold, park), and record the verdict (4.2–4.4). A failed line goes back to the builder before anything else.
