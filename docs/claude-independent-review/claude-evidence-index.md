# Evidence index

> **Independent Claude Review — Advisory, Non-Normative, No Implementation Authorization.**

- Archive: [evidence/](evidence/README.md). Written 2026-12-25, after the three review phases of 2026-12-24.
- Handover for Codex, in Arabic: [claude-codex-handover-ar.md](claude-codex-handover-ar.md).
- Finding details: [001–036](claude-validated-findings-register.md) and [037–048](claude-phase3-findings-register.md).

This archive preserves evidence. It is not a new audit, and it changes no finding.

## 1. Applies to every artifact

| Point | Value |
|---|---|
| Original tested revision | `b43b29d0b2eab0115e861c515fc0906cf7ecfaee`, branch `codex/full-platform-build` |
| Dependencies | The project's own locked packages, Node 24 or later (used: 26.13.1), 64-bit Windows. Extra needs are named per group |
| How to run | One disposable workspace for all scripts: [evidence/README.md](evidence/README.md) |
| Safety | Synthetic data, simulated providers, private databases on `127.0.0.1`. A guard refuses to run elsewhere |
| Never | The real checkout, a real `.env`, the owner's Docker services, a real provider account |
| Origin and changes | [evidence/provenance.json](evidence/provenance.json) lists origin, hashes and changes for each file |

**Status words**

| Word | Meaning |
|---|---|
| **Reusable** | Ran again from this archive at `b43b29d` with the same result (section 5) |
| **Adapt** | Ran again at `b43b29d`, but depends on exact text in the compiled code or tests. Expect to update it for other revisions |
| **Measurement** | Figures depend on the computer. Compare before and after on one computer. Do not use as pass or fail |
| **Not rerun** | The archived copy was only checked for syntax, or its trial could not finish for the reason given |

A script that prints a finding does not fail. It shows behaviour, and you compare its output with the "Correct behaviour" column. These scripts are not regression tests. A fix still needs its own test in the project's suite.

## 2. Artifacts

### 2.1 Harness — `evidence/harness/`

| File | Purpose | Status |
|---|---|---|
| `review-guard.mjs` | Safety layer. New, written for this archive | Reusable, refusals tested |
| `prepare-workspace.mjs`, `stop-clusters.mjs` | Make a workspace; stop its databases. New | Reusable |
| `mktemplate.mjs` | Empty database with all 285 migrations | Reusable |
| `pgx.mjs`, `base.mjs`, `world.mjs`, `stub.mjs` | Private databases; the app in process; a synthetic company through the real API; blocked external traffic | Reusable |
| `repro-par.mjs`, `q.mjs` | Run one reproduction; read the month database | Reusable |

### 2.2 Confirmed findings — `evidence/findings-repro/`

Each generator cuts one of the project's own compiled integration tests at a marker and adds steps. Status of all generators: **Adapt**. Run: `node <generator>`, then `node repro-par.mjs <reproduction>`.

| Generator → reproduction | Findings | Correct behaviour | Observed at `b43b29d` |
|---|---|---|---|
| `repro-make` → `repro-warning.js` | 001 | One uncertain message affects its own conversation only | Connection becomes `WARNING`; another conversation gets 409 `PINNED_CONNECTION_NOT_READY`, even after the manager reviews the message |
| `repro-make` → `repro-intake.js` | 003 | A failing record is set aside; the next is processed | 20 of 20 cycles failed; the good record stayed waiting |
| `repro2-make` → `repro2-outage.js` | 001; permission checks held | Same as 001. A queued message is not sent once permission is gone | Part A: 1 message uncertain, 4 stuck. Part D: 0 provider calls in 4 of 4 cases. Part F: 16 of 16 sent once by six workers |
| `repro3-make` → `repro3-consent.js` | 024, 034 | Owner decision 3 | Both branch managers get 403 for a shared contact, then a new message is accepted. Branch B's manager reads branch A's evidence text |
| `repro4-make` → `repro4-approval.js` | 005 | Sender health alone does not void an approval | 200, then 409 `AI_LIVE_DATA_TRANSFER_DISABLED` after the first delivery |
| `repro5-make` → `repro5-webhook.js` | 002, 027, 033 | Every readable item is stored; the rest is kept for review | One unfamiliar item: 400 and nothing stored. Unusual characters: 500 and nothing stored. 101 messages: 400 |
| `repro-bsuid-make` → `repro-bsuid.test.js` | 002 | Same | Same, with a customer who hides their phone number. Run with `one.mjs` |
| `repro6-make` → `repro6-pay.js` | Held | One payment and one enrolment | Exactly one of each after 5 parallel events, 6 repeats and late `failed`/`expired` events |
| `repro7-make` → `repro7-race.js` | Held in part | One winner; one stored message | 12 parallel assignments: 1 success, 11 conflicts. 10 equal sends: 1 row. **See weakness W1** |
| `repro8-make` → `repro8-limit.js` | 028 | The limit applies | Calls 3 and 4 refused with 429. The limit works; no project test would notice its loss |
| `poison.mjs` (direct) | 003 | One failing follow-up does not stop other steps | 8 failed cycles in 15 s; recovers when the fault is removed. Status: Reusable |

### 2.3 Deadlock — `evidence/deadlock/`

Finding 036. Needs: a quiet computer. Status: **Measurement**; `make-comparison-build.mjs` is **Adapt**.

| | Before (`dist`) | After (`dist-fix`, one query locks in the other order) |
|---|---|---|
| Correct behaviour | No deadlock, no accepted message marked uncertain | Same |
| Observed, 100 s of load | 18 deadlocks. 340 sent, 41 queued, 6 `UNKNOWN`, 4 `FAILED`; 6 conversations blocked | 0 deadlocks, 407 of 407 sent |

- Rerun from the archive with 45 seconds of load: 8 deadlocks and 1 uncertain message before, 0 and 0 after.
- Use 100 seconds per side, as in the original. Allow about 3.5 minutes for each: after the load, the script waits 75 seconds for the queues to empty. A stopped run reports no deadlock count.
- `results/database-deadlocks-excerpt.txt` holds PostgreSQL's own report of the statements involved.
- The changed build is a measuring aid. It is not a reviewed fix.

### 2.4 Business lifecycle — `evidence/business-lifecycle/`

Through the real API with a simulated WhatsApp provider. Run: `node biz1.mjs` and so on, about 10 seconds each. Status: **Reusable**.

| Script | Findings | Correct behaviour | Observed at `b43b29d` |
|---|---|---|---|
| `biz1` | 040 | Fair distribution, no duplicate contact, no lost lead | Held. 5 night leads stayed unassigned after staff returned |
| `biz2` | 006, 017, 037, 040 | Staff can answer a customer who writes first | 409 until a manager records permission by hand |
| `biz3` | 001 | One timeout affects one conversation | The branch cannot send; still so three days later |
| `biz4` | 044 | A second payment request is recognised as one | Second open request accepted (201); an earlier payment is not visible after a transfer. **See W5** |
| `biz5` | 043 | Live and test money separate; no work left on a closed lead | Money correct. Follow-ups of closed leads stay overdue |
| `biz6` | 038, 040 | Staff can answer existing customers while a campaign is stopped | 409 `MESSAGING_NOT_ACTIVE`; queued messages fail |
| `biz7` | 001, 039 | Fixing the cause frees the conversation | An outage is cleared by "open conversation". After a 24-hour failure or a blocked first AI message, only closing, reopening and waiting for the customer works |
| `biz8`, `biz8b` | 039 | A new owner can work | After "unassign, then assign": 409 `LEAD_UNASSIGNED` |
| `biz9` | 040, 042 | A returning customer reaches staff | Reopens the lead with the setting on; goes to manual review without it |

### 2.5 Analytics and money — `evidence/analytics-finance/`

| Script | Findings | Correct behaviour | Observed | Status |
|---|---|---|---|---|
| `an.mjs` | Held; background for 043, 045 | Every figure equals the independent calculation | 13,591 checks, 0 differences | Reusable, 32 s |
| `dst.mjs` | Held | No follow-up time shifts at a clock change | 6 time zones, every half hour of 2027, 0 wrong | Reusable, 10 s |

The reference calculation is my own reading of the rules. Where a rule changes by owner decision, change the reference first.

### 2.6 Simulated month — `evidence/month-simulation/`

Findings 037–045. The scenario is defined in `month-events.mjs` (planned events) and at the top of `month.mjs` (branches, staff, daily volumes). Status: **Reusable**, tried again with 10 days. A full run took 7.3 minutes.

| Script | Purpose | Observed |
|---|---|---|
| `month.mjs 42 1 keep` | 42 days, 4 branches, 28 agents, 13 campaigns | 2,701 leads, 37,241 operations, 213 payments and 213 enrolments. No lost message, no wrong follow-up owner |
| `mc-1` to `mc-4` | Independent check of every report | 19,671 checks, 0 differences |
| `mled.mjs` | The script's own ledger against the database; workload; waiting customers | 0 differences. 486 open leads waited for an answer with nothing blocking it |
| `mca.mjs` | Matching work | 2,075 messages came from customers with several live conversations; in 844 cases only one lead was open |
| `dashq.mjs` | Dashboard cards against customers really waiting | Up to 3 of 51 waiting customers missing from an agent's card |

- This is accelerated time. It does not show 42 days of running.
- Random choices use a fixed seed, but parallel work and the current date change some counts.
- `month-days.json` holds the daily state. `first-comparison-superseded.txt` is kept only to show a correction of mine.

### 2.7 Isolation — `evidence/isolation/`

| Script | Correct behaviour | Observed | Status |
|---|---|---|---|
| `sweep.mjs <database>` | No role reads or changes a record outside its scope | 5,098 foreign reads and 24,354 foreign writes, none succeeded. 695 reads answered 200 with an empty list | Adapt |
| `sw.mjs` | Summary of the three runs | 150 read routes reached with data, 160 never reached | Adapt |

`sweep.mjs` needs a database already filled by browser scenarios. The three originals (`p1`, `p2`, `s2`) no longer exist. Fill new ones with `e2e.mjs`; the number of routes reached will differ. **The 160 unreached routes are not proven safe by this test.**

### 2.8 Load and capacity — `evidence/load/`

Status: **Measurement**. Needs: a quiet computer and up to 16 GB of disk space.

| Script | Findings | Observed |
|---|---|---|
| `load-pg`, `load-seed`, `load-api`, `load-run`, `load-top`, `load-fixsess` | 010, 015, 035 | 100,000 leads, 500 simulated staff: p95 11 ms, no errors |
| `thr.sh`, `f2.mjs` | 021, 035 | `thr.sh` **not rerun**, because it builds 250,000 leads. Full report for the Super Admin: about 2.1 s at 100,000 leads, 500 error at 250,000 (8-second limit) |
| `search1m.mjs` | 021 | **Not rerun:** it needs more than 700,000 leads. One million leads: 0.6 ms with one index, about 1,850 ms with the combined condition |
| `msgbench.mjs` | 033 | 17.6 messages per second with 4 workers, 28.9 with 8 |
| `perf.mjs` | 021 | First small measurement at 50,000 leads. No result file kept. Its last two lines call a route that does not exist |

### 2.9 Endurance, memory and recovery — `evidence/endurance-recovery/`

| Script | Findings | Correct behaviour | Observed | Status |
|---|---|---|---|---|
| `soak.mjs 12` | 036 | Recovers alone; no lost message | 12 min, 16 processes, database killed for 20 s: 33,124 staff requests succeeded, 1,485 messages sent and 5 uncertain. Memory 1,030 → 1,110 MB. 10 deadlocks | Measurement |
| `stack.mjs stack 40` | 009, 015 | Same | Survived a 15 s outage; ready 1.4 s after the database returned. 930–1,086 MB in total | Measurement |
| `leak.mjs 3000`, `leakin.mjs` | Held | Memory stays level | 3,150 sends at 11.9 MB; 4,000 receipts at 7.3 MB | Reusable |

"Database recovery" here means the database process was killed and restarted. Restoring a backup was not part of these scripts.

### 2.10 Broken guards — `evidence/mutation/`

Finding 028. Each run breaks one guard in a scratch copy of the build and runs the project's own tests. Status: **Adapt**.

- Correct behaviour: at least one test fails for every broken guard.
- Observed: 13 guards, 11 noticed, 2 not noticed (AI approval context, AI hourly limit). Seven of eight candidate test files were tried for those two; `ai-customer-handoff` was not.
- `NOTICED` only means that a test failed. First run the same test unbroken, so that an unrelated failure is not counted.

### 2.11 Browser — `evidence/browser/`

Needs: Microsoft Edge. The `ui` scripts also need the month database and `ui-server.mjs`. They find elements by their Arabic text, so a text change breaks them. Status: **Adapt**.

| Script | Findings | Observed |
|---|---|---|
| `ui5-cases`, `ui5` | 039, 041 | Eleven blocked situations. In five, the reply box is open and the refusal, a raw code, comes only after sending |
| `ui7-cases`, then `ui7`, `ui10`; `ui4`, `ui6` | 037, 040, 042, 044 | Workflows with counted steps. `FAIL` mostly means that my script did not find a button |
| `ui8` | Held | Default views show every figure they receive. Values missing in the achievement view belong to chart metrics that were not selected |
| `ui11`, `ui14` | 038, 042 | `ui11` needs a long month: in a 6-day month nobody was waiting for its agent, and it stopped. Longest wait, 816 hours, at place 47 of 48. Waiting conversations without a controller are in no reply card |
| `ui2`, `ui3` | 007, 041, 046 | Text of every page and of one lead, per role |
| `e2e` + `zz-session.spec.ts` | 029 | After the session ends, 5 of 6 pages show `Error: AUTH_REQUIRED`; sign-in never appears |
| `e2e` + `zz-review.spec.ts` | 007, 016, 025 | Every page in four combinations: Arabic, English dark and French on a desktop width; Arabic dark on a phone width |

Screenshots, synthetic data only: `session-ended.png` (029), `reply-while-campaign-stopped.png` (007, 038, 041), `waiting-list-without-waiting-time.png` (042).

### 2.12 The project's own suites — `evidence/suite-runs/`

Finding 014. `shard-run.mjs` and `one.mjs` ran the project's 110 integration files on private databases; `browser-scenarios.txt` covers the 157 browser scenarios.

- Observed: 108 files passed at first. `lead-imports` passed 22 of 24 tests, because two need the virus scanner. `ai-customer-handoff` passed with a longer time limit.
- Every browser scenario passed at least once across several runs, not all in one run.
- `shard-run.mjs`: **Not rerun**, because it runs the whole suite. `one.mjs`: **Reusable**.

## 3. Weak or corrected evidence

Read this before you rely on a result.

| # | What is weak | Use instead |
|---|---|---|
| W1 | `repro7`, "send during reassignment", 14 rounds: every send was refused with 404 and the provider was never called. It proves nothing about that race. The Phase 2 progress log overstated it | `repro2-outage`, part D |
| W2 | `repro7`, "reads during sign-out": refused for another reason. No evidence about that race | None |
| W3 | `repro2`, part E, "permission withdrawn during the provider call": 0 ms, so the moment was not hit | None |
| W4 | One later `repro6` run ended with an error in my own last query | The archived complete run, and the rerun in section 5 |
| W5 | `biz4`, lines F9, F10 and S4: my helper dated payments a moment before their request, so they were rightly not counted | `biz5`, line F9, and the rerun |
| W6 | `filters1m`, lines with status 0: my time limit had stopped the API | The other lines |
| W7 | `mutation-results`, first run: two patterns did not match and some tests were unsuitable | The later runs in the same file |
| W8 | `first-comparison-superseded`: 84 differences came from my reference | `mc-1` to `mc-4` |
| W9 | `stack`, last step: error in my script | `poison` |
| W10 | `biz1`: the complete run was printed only in part; `biz8`: last part used a wrong route | Rerun `biz1`; `biz8b` |

## 4. Not available or left out on purpose

| Item | Reason |
|---|---|
| The review's code copy, all test databases, the changed build | Deleted after Phase 3. The scripts can make new ones |
| The filled databases for `sweep.mjs` | Deleted. Not reproducible exactly |
| `month-ledger.json` (2.2 MB) and the session files of the load runs | Contain generated session tokens. The scripts write new ones |
| Full PostgreSQL logs | Large. Only the deadlock excerpt was kept |
| About 150 other screenshots | Repetitive. The text results cover them |
| Scripts for one-time debugging, text checks and drafts | Not evidence |
| Unmeasured: a backup restore, a live provider, a run longer than 12 minutes | Never done in this review |
| 004, 008–013, 018–020, 022, 023, 026, 030–032, 047, 048 | No dedicated reproduction, or only partial evidence. Based on source, documentation or provider pages, as the registers state |

## 5. Trial of the archive, 2026-12-25

The archived copies were run in a new disposable workspace made with `prepare-workspace.mjs`, at the same revision. The purpose was to check the archive, not to audit the platform again. Results are in `evidence/verification/`.

| Group | Rerun | Result |
|---|---|---|
| Guard | 5 forbidden starts, 6 forbidden deletes, 1 running database | All refused |
| Reproductions | All 10 generated ones and `poison` | Same result lines. In `repro6`, only the order of six equal requests differed, and its last query now works |
| Deadlock | Both sides, 45 s of load | 8 before, 0 after |
| Lifecycle | `biz1` to `biz9`, `biz8b` | Same behaviour. Random owner names and times differ. `biz4` differs in the three lines named in W5 |
| Analytics | `an`, `dst` | 13,591 checks, 0 differences; 0 wrong times |
| Month | 10 days, then all checks | 19,671 checks, 0 differences |
| Isolation | One database filled by one spec file | 71 foreign reads answered 200, none with content. 113 routes reached with data |
| Load | 3,000 leads, short | Scripts work. The figures are not comparable with the original |
| Endurance | `soak` 1 min, `stack` 15 s, `leak` 300, `leakin` | Recovered; no lost message; memory level. No deadlock in the short `soak` |
| Broken guards | 7 of the 11 noticed ones; the 2 unnoticed ones, each with two test files | The 7 were noticed by a real test failure. The 2 were again not noticed |
| Browser | `ui2` to `ui8`, `ui10`, `ui14`, both spec files | Same behaviour. The ended session again shows the error on 5 of 6 pages |

Not tried: `shard-run`, `thr.sh`, a full `search1m`, `npm ci` as the install step, and any other operating system.

Things to know before a run:

- Do not run two scripts that use the same database name at the same time (`biz8` and `biz8b`). The guard now refuses this.
- `mut3.mjs` without the setting `T` would report every guard as noticed. The archived copy stops instead.
- A script stopped from outside may leave its database running. Use `stop-clusters.mjs`.

## 6. Content check

Every archived file was searched for keys, tokens, session values, passwords, e-mail addresses, phone numbers, machine paths, user names, deletes, process stops and references to the owner's services.

- Found and removed: machine paths. Left out: files with generated session tokens.
- What remains is synthetic: the database password `x`, addresses under `.test`, and numbers starting with `+1555`.
- Deletes go through the guard. Scripts stop only processes that they started.
- The three screenshots were viewed. They show synthetic names only.
