> **Independent Claude Review — Advisory, Non-Normative, No Implementation Authorization.**

# Review Progress

## Baseline
- Repository: `C:\Bashar\DEV\PROjects\Lead Operations Platform\Lead-Operations-Platform` (only git checkout found with this name; the session was opened in `C:\Bashar\DEV\PROJ\...`, a stub without source).
- Branch: `codex/full-platform-build` — Commit: `b43b29d0b2eab0115e861c515fc0906cf7ecfaee` (2026-12-23), in sync with `origin`.
- Working tree at start: clean (0 changed), 1376 tracked files. Review start: 2026-12-24.

## Checkpoints
- [x] CP0 Baseline recorded; review files created.


## Execution environment for checks
All builds/tests run in a disposable clone of the reviewed commit in the session scratchpad (outside the repository) with disposable embedded PostgreSQL 18 clusters on loopback, synthetic data, and an allow-listed environment. Docker was stopped and was not started. The owner's `.env`, `.local/` and databases were not read.

## Actual verification results
| Check | Result |
|---|---|
| Backend `tsc` build | exit 0 |
| Web `tsc` typecheck | exit 0 |
| Web `vite build` | exit 0; main chunk 436.72 kB (136.60 kB gzip) |
| Unit tests (`dist/test/*.test.js`) | 230/231; 1 failure = missing `.local/` directory in a fresh clone; that file passes 6/6 once the directory exists |
| `scripts/*.test.mjs` | 3/3 |
| `npm audit` | 1 moderate (`semver` ReDoS), 0 high, 0 critical |
| Migrations 001→286 on a clean cluster | exit 0 |
| Integration tests | see CP3 to CP5 |

- [x] CP1 Read: `AGENTS.md`, `README.md`, `docs/product-decisions.md`, `docs/02-*`, `app.ts`, `security.ts`, `auth.ts`, routing, intake (manual/source/import), workers, messaging send path.

## Candidate findings (pre-reconciliation, independent of previous audits)
1. UNKNOWN send outcome sets the whole messaging connection to WARNING; claim/policy require CONNECTED; only a manual test-send restores it (`send-worker.ts:343-345`, `:41`, `policy.ts:19`, `messaging-test-send.ts:167`). To reproduce.
2. Source intake has no failure cap for unexpected exceptions; oldest item is always re-picked (`sources/intake.ts:93-107`, `source-retrieval-worker.ts:32-41`). To reproduce by fault injection.
3. Global and login rate limits keyed on socket IP with no `trustProxy` option (`app.ts:128-148`, `server.ts:6`).
4. Provider 4xx codes are collapsed to PROVIDER_SEND_REJECTED (`providers.ts:47-55`). To check against Meta documentation.
5. Unit suite depends on a pre-existing `.local/`.
6. Single credential key version, no rotation path (`credentials.ts:17,21`).

- [x] CP2 Read: inbound events, event retry, Meta messaging/source webhooks, conversations routes, consent, test-send, payments (intent, dispatch, confirmation, state, Stripe/PayPal webhook, bank requests), AI customer path (proposal, worker, send, handoff, follow-up, runtime approval, effective context).

### Reproductions in a disposable database (synthetic data, stub providers)
| Reproduction | Observed |
|---|---|
| One `UNKNOWN` provider outcome on sender A | connection `CONNECTED` -> `WARNING`; an already queued message of another lead on sender B is no longer claimed; a new send in that other conversation returns 409 `PINNED_CONNECTION_NOT_READY` and marks that conversation; manager acknowledgement and a later `delivered` callback leave the connection `WARNING`; after the connection is restored the other conversation still returns 409 until it is re-opened through `POST /api/leads/:id/conversations` |
| AI context hash with sender health `HEALTHY` vs `DEGRADED` | different hashes, although both states are allowed to send |
| Fault injected in one source submission (DB trigger raising on one contact name) | 20 of 20 intake cycles failed; the three valid submissions behind it stayed `VALIDATED` with 0 attempts |

## CP3 — integration run completed, further domains read

- Integration suite: 110 test files. 108 files passed. `lead-imports` 22/24 (2 failures need a real local ClamAV: environmental). `ai-customer-handoff` did not finish inside the time limits used so far; being investigated (earlier wording "hang" is provisional).
- The runs used disposable embedded PostgreSQL clusters in a temporary clone; the owner's databases were not used.
- Performance probe (50,000 synthetic leads, single client, median of 4): Super Admin list 3 ms, text search 166 ms, phone search 254 ms, dashboard 96 ms; Manager (12.5k leads) search 45–72 ms; Agent (2.5k leads) 11–17 ms. Not covered: concurrency, large conversation/payment volume.
- Additionally read: exports, contacts, notifications, automation, fields, staff scope, analytics, imports (mapping, parser, ZIP safety, isolation, review), Google Sheets/OAuth, media storage and inbound worker, AI inference provider, handoff summary, follow-up policy, payment connections, recovery rehearsal, operation health.
- Historical audits have NOT been read yet (independence rule).
- Next: browser checks in the temporary clone, remaining payments/campaign/frontend code, then the initial findings register.

## CP4 — Remaining backend domains read; browser run in progress

- Read since CP3: source evaluation/bindings/historical import, payment webhook routes, outbound enqueue, AI qualification / initial contact / operations topics / Copilot rewrite, handoff SLA routes, Google export delivery, runbook deployment and backup sections, rest of `web/src/main.tsx`, `web/src/api.ts`, CSS direction and theme rules.
- `ai-customer-handoff` integration test: it does stop progressing on this machine. The SQL log shows the summary context check taking about 140 ms while `test-integration/ai-customer-handoff.test.ts:188` gives that worker a 100 ms lease; the worker returns before calling the adapter and the test then awaits a promise that is never resolved. A rerun of a scratch copy with only that lease value changed was started to confirm the cause (result to be recorded).
- Browser E2E batch 1 (Edge, disposable database, synthetic data) started; result to be recorded.
- Historical audits have still NOT been read. Next: visual pass, initial findings register, then reconciliation.

### CP4 addendum — run results
- Browser E2E batch 1: 14 of 48 selected tests executed, all 14 passed; the run was then ended by my own 240 s limit (not a failure). Remaining tests of the batch were not executed in that run.
- `ai-customer-handoff`: with only the scratch copy's lease raised from 0.1 s to 0.6 s the test moves past the point where it previously stopped. Cause confirmed: test timing, not product logic. Final result of that rerun to be recorded.
- External check started: Meta documentation on WhatsApp usernames / business-scoped user IDs versus the webhook parser that requires a phone number.

## CP5 — Initial findings register written before reading any earlier audit

- `claude-findings-register.md`: 23 entries (2 High, 7 Medium, 8 Low, 6 Informational).
- New reproduction: signed inbound webhook without a phone number, mixed batch and `played` status all return 400 and store nothing (disposable database, real route, synthetic signature key).
- `ai-customer-handoff` passes in 155 s in a scratch copy with only the lease changed (0.1 s to 0.6 s).
- Browser: wrong password in Arabic shows `Error: INVALID_CREDENTIALS`; invalid stored language gives a blank page. Three-role visual walk running.
- Next: visual results, then reconciliation with the earlier audits.

## CP6 — Visual results, reconciliation, reports drafted

- Visual walk: 120 page views (80 light, 40 dark), three roles. No horizontal overflow, wrong direction, missing heading or low-contrast text measured. Inputs first flagged as unnamed are wrapped in labels: false positives.
- My first walk did not switch to dark mode (wrong button); it was repeated correctly.
- Two of my browser runs overlapped once. The second did not start, and it deleted trace files of the first, which marked one case failed after its pages were captured. The batch was rerun alone.
- Earlier audits read. 17 of 54 earlier findings checked in the current code; no regression found among them.
- CLAUDE-024 to CLAUDE-026 added after the audits were opened (checking report statements; screenshot review). My first wording on payment proof was too strong for manual bank transfers and was corrected.
- Written: platform explanation, comprehensive review, executive summary, coverage. Remaining browser specs running.

## CP7 — Browser suite complete, reports final

- Browser tests: 156 of 156 passed at least once, over several runs. Eight distinct tests failed first because of my parallel setup and passed when run alone (details in the coverage file).
- Additionally read: Alma modules, payment-method routes, bank worker, bank account and confirmation routes, branch transfer route and migration 254. Only CLAUDE-026 resulted.
- Register: 26 findings (2 High, 7 Medium, 10 Low, 7 Informational).
- All cited paths exist, and the main cited lines were checked against the code.
- Remaining work: none within this review. What was not covered is listed in the coverage file.
- Next action: owner reads the executive summary and decides. Nothing here authorizes implementation.

---

# Phase 2 — Adversarial deep review and extended assessment

## P2-CP0 — Start
- Date: 2026-12-24. Same commit as phase 1 (`b43b29d0b2eab0115e861c515fc0906cf7ecfaee`). The six phase 1 reports are kept as historical evidence; only this progress file and the coverage file continue to be updated.
- All experiments run in the disposable clone outside the repository, with disposable PostgreSQL clusters and synthetic data.
- Order of work: discrepancies, challenge of the 26 findings, coverage gaps, structure and hygiene, environments, reliability tests, load tests, hosting research, SaaS, reports, integrity check.

## P2-CP1 — Discrepancies resolved
- **Browser scenarios: 157, not 156.** `test-e2e/returning-lead-intake.spec.ts:7` generates two scenarios in a loop at one line. My phase 1 tally keyed on file and line and merged them. Matching by file and full title gives 157 listed, 157 passed at least once, 0 missing. This equals the earlier remediation count.
- **CLAUDE-022 was partly wrong.** I called the 2026-11-23 exercise the last real restore. `docs/audit-remediation-report-ar.md:57,96` records a restore of the owner's backup on 2026-12-23 (315 tables, equal row counts, schema 276, no network) before the upgrade to 286, and a restore of the synthetic Preview database after all 285 migration files. To be reclassified in the validated register.

### P2-CP2 — 2026-12-24 — findings re-challenged by execution (in progress)

Executed on the disposable clone and disposable PostgreSQL clusters only.

| Subject | Result |
|---|---|
| 001 outage, 5 queued messages | Current behaviour: 1 provider call, 1 `UNKNOWN`, 4 still `QUEUED`. If `WARNING` stayed usable: 5 calls, 5 `UNKNOWN`. My Phase 1 option "let WARNING remain usable" is withdrawn as unsafe |
| 001 crash after dispatch | Message `UNKNOWN`, connection stays `CONNECTED` (inconsistent with the timeout path) |
| Authority change while queued | Consent revoked, do-not-contact, reassignment, author deactivated: 0 provider calls each |
| Six parallel workers, one sender | 16 accepted, 16 sent, 0 duplicates |
| 005 approval sequence | Approved while the default sender is `DEGRADED`; after the first delivered message sets `HEALTHY`, inference returns 409 and the approval shows `stale`. It becomes valid again if health returns to the old value. Only happens when the campaign resolves a sender |
| 024 shared contact | Both branch managers get 403 for revoke and do-not-contact; new messages are still accepted; administrator revoke works and gives 0 provider calls |
| 002 documentation | Meta page (changelog top entry 2026-11-05) confirms `from`/`wa_id`/`recipient_id` can be omitted, status `played` exists, retries last up to 7 days, payload up to 3 MB |
| Full stack, 16 processes | About 930 MB private memory idle, 19/19 pulses, survived a 15 s database outage |
| Isolation sweep | 5,098 foreign reads: no foreign data. 24,354 foreign writes: none succeeded, no 5xx. 160 read routes had no data to test |
| Browser inventory | 157 = 157 (my 156 was a counting error) |
| Structure | No runtime import cycles; 4 type-only cycles |

Next: mixed webhook batch, finance ordering, concurrency, soak, load, hosting research, SaaS study, then the ten reports.

### P2-CP3 — 2026-12-24 — adversarial tests finished, load tests started

| Subject | Result |
|---|---|
| 002 mixed batches (signed, synthetic) | One item without a phone, a `played` status, or a status without `recipient_id` rejects the whole batch with 400 and stores nothing. A NUL character or a lone surrogate in a text gives 500 and also loses the batch (new). 100 messages accepted, 101 rejected |
| 005, 024 | Reproduced end to end, not only by hash or reading |
| Payment ordering | Six events at once and six repeats of one event: exactly one payment and one enrolment. Late `failed`/`expired` events change nothing |
| Races | 12 assignments on one version: 1 success, 11 conflicts. Send against reassignment, 14 rounds: 0 unauthorised sends. 10 sends with one key: 1 row |
| Guard-breaking check | 13 guards broken one at a time in scratch copies of the build. Eleven were noticed by an existing test, some only by a test outside the closest file. Two AI guards (approval context hash, hourly request limit) were not noticed by the tests tried |
| Repository hygiene, dependencies | Inventory complete |
| Prices and provider documents | Meta, Hetzner, OVH, DigitalOcean, Render and AWS pages read |
| Load, 10k and 100k leads | 0 errors. 100k with 500 simulated staff: p95 11 ms |
| Docker | Docker Desktop is not running and was not started, because it belongs to the owner. Only repository definitions were reviewed |

Next: 500k and 1M stages, soak and fault tests, SaaS study, ten reports, integrity check.

### P2-CP4 — 2026-12-24 — load tests finished, seven reports drafted

| Subject | Result |
|---|---|
| Load, 500k and 1M leads | Normal work stays fast (p50 4 to 8 ms). At 1M, organization-wide analytics and a search without a match exceed the 8 s limit and return a generic 500 (new, CLAUDE-035) |
| Search cause | The combined "or" condition prevents use of the existing indexes: 0.6 ms with the index alone, about 1,850 ms in the combined shape. PostgreSQL settings (`jit`, `work_mem`) do not solve it |
| Messaging benchmark of the project | 17.6 messages/s with 4 workers, 28.9 with 8, simulated 0.1 s provider delay, no duplicates |
| AI limits | Hourly limit works (third call 429 with a limit of 2). Seven of eight test files that use this path did not notice when it was removed |
| Ended session (browser) | User stays inside with `AUTH_REQUIRED`; the sign-in screen does not appear (new, CLAUDE-029) |
| Clock changes | Every half hour of 2027 in six time zones: no wrong conversion; missing and repeated times are refused with their own code |
| False alarm, recorded | An API stop during one timing run was caused by my own 110 s limit, not by the platform |

Next: 250k threshold, 10-minute endurance and fault run, reliability report, final recommendations, coverage update, clean-up and integrity check.

### P2-CP5 — 2026-12-24 — endurance run finished, all ten reports written

| Subject | Result |
|---|---|
| Endurance, 12 minutes, 16 processes, database killed for 20 s | About 33,000 staff requests, 1,501 incoming messages, 1,490 replies. No accepted message lost, no duplicate, memory 1,030 to 1,110 MB, clean stop |
| New finding, CLAUDE-036 | 10 database deadlocks between incoming handling and outgoing results. In 5 the provider's answer was lost and the message became `UNKNOWN` |
| Before/after check in scratch copies | Original lock order: 18 deadlocks, 7 lost answers. Connection first: 0 and 0, 407 of 407 replies sent |
| Memory leak check | None in the send path (3,150 messages) or the incoming path (4,000 messages) |
| Load, 100k and 250k, single user | Administrator reports: 1 to 2.2 s at 100k. At 250k several exceeded 8 s, while the laptop ran at about a third of its normal speed, so that value is pessimistic |
| Correction in my own capacity report | Agents can open the overview report for their own leads. The first draft said they could not |

Reports added since P2-CP4: long-term reliability, final recommendations.

### Final checkpoint — 2026-12-24 — phase 2 complete

- **Repository:** commit unchanged (`b43b29d0b2eab0115e861c515fc0906cf7ecfaee`), no tracked file modified, nothing committed or pushed. The only additions are the 16 documents in this folder.
- **Phase 1 reports:** content unchanged. Only this file and the coverage file were extended.
- **Owner resources:** no existing database, credential file, Docker resource or environment setting was opened or changed.
- **Clean-up:** all scratch databases, copies and processes created for this review were removed or stopped. Text logs and test scripts remain in the temporary folder of this session.
- **Reading order:** start with `claude-final-recommendations-ar.md`, then `claude-owner-decisions-analysis-ar.md`.
- **Still open, by nature:** live providers, a real server, long operation, and the owner's six decisions.

---

## Phase 3 — Real-world business validation (started 2026-12-24)

Independent Claude Review — Advisory, Non-Normative, No Implementation Authorization.

### P3-CP1 — 2026-12-24 — isolated copy, analytics audit and business scenarios

- **Set-up:** fresh copy of commit `b43b29d` outside the repository, embedded PostgreSQL 18 on local ports, simulated WhatsApp and AI providers, synthetic data only. The owner's environment, databases and system clock were not touched. SHA-256 of all 16 earlier files recorded before the first change.

| Subject | Result so far |
|---|---|
| Independent analytics recalculation | 13,591 comparisons between my own calculation and the API: 0 differences (overview, drill-down, groups, agents, achievements with DST days, dashboard) |
| Business scenarios | About 60 situations on identity, staff, campaigns, communication, payment and enrollment |
| Messaging consent | Cannot be recorded at intake. A customer who writes first cannot be answered until a manager types consent by hand, one contact at a time |
| Paused or ended campaign | Staff can no longer answer existing customers, contrary to business rule 18 |
| Unassign, then assign again | The conversation stays blocked for the new agent. Same result after an employee leaves and the leads go to review |
| One provider timeout (CLAUDE-001) | Reconfirmed with a new consequence: after the repair, every conversation that somebody tried to use stays blocked until it is reopened by hand |
| Bank transfer with its true date | Refused when the money arrived before the request was created |
| Tested and found sound | Assignment under load, capacity, two managers at once, identity matching, payment confirmation, duplicate proof, currencies, TEST and LIVE separation |

- **Corrected suspicion:** I expected follow-ups to stay without an owner after "unassign, then assign". The test showed that they move correctly.
- **Next:** finish the simulated month, compare its figures independently, integrations, role walkthroughs, guides, reports.

### P3-CP2 — Month simulation and independent figures (2026-12-24)

- Simulated month finished: 42 calendar days, 30 weekdays, 4 branches, 28 agents, 2,701 leads, 21,345 messages, 213 confirmed payments and 213 enrollments. Every day ended with no lost message, no payment without enrollment and no follow-up with the wrong owner. This is accelerated business time, not 30 days of running time.
- Independent calculation on the synthetic analytics set: 13,591 checks, 0 differences.
- Independent calculation on the month's raw records: first run 84 differences, all from 4 paid leads moved between branches. The approved rule (`docs/02-business-rules-permissions.md`, protected records after a branch transfer) explains them; my reference had not modelled it. After correcting my reference: 19,671 checks, 0 differences. Covers overview, drill-down, groups, achievements, lists, dashboard, money records, all-modes view, qualification completion and exports.
- Ledger kept by the simulation and database agree: 2,701 leads, 319 bank requests, 213 confirmations.
- Next: walkthrough of the interface with the three roles, then the reports.

### P3-CP3 — Interface walkthrough and returning customers (2026-12-24)

- The built interface was served locally against the disposable month data and used in Edge as agent, manager and Super Admin. Every page and tab opened with no page error and no server error.
- Figures on screen compared with the data received, for 5 combinations of role and language and both report views: default views show every figure. In the achievement view the only values not on screen belong to the chart metrics that were not selected.
- Eleven workflows completed or walked, with clicks counted.
- Returning-customer setting tested separately: with the setting on, a customer who writes to a closed lead reopens it automatically. My simulated month had left it at its default, so its matching load is higher than a configured company would see.
- New observation: closing a lead leaves its conversation open. Of 2,075 month messages from customers with several live conversations, 844 had only one open lead at that moment.
- Next: write the register, the audit reports, the three acceptance guides, the remediation plan and the summary.

### P3-CP4 — Reports, reconciliation and clean-up (2026-12-24)

- Written: 11 Phase 3 files. New findings 037–048; every finding 001–048 has exactly one place in the consolidated plan. Six new owner decisions (7–12); the six earlier ones stay open.
- Corrected while writing: 407 stop requests are attempts, 98 of them refused. Lead entry by managers is 10.7 per weekday, not 12.7; the rest were failed attempts of my own simulation. A bank payment reduced by fees fails because of its date, not because of a clash with the earlier entry.
- **Clean-up:** stopped the two programs started for Phase 3 (local interface server and test database). Deleted the temporary code copy and all test databases after checking that nothing in them linked elsewhere. Logs, scripts and notes remain in the session's temporary folder only.
- **Integrity:** HEAD is still `b43b29d`, on `codex/full-platform-build`. `git status` shows only this review folder. 14 of the 16 earlier files are byte-identical to their state before Phase 3; the other two are this file and the coverage file, which were only extended.
- **Phase 3 is complete.** No further general audit is proposed.

### Evidence preservation and handover (2026-12-25)

- Not a new audit and no fix. Scripts, test scenarios and cleaned results of the three phases are in `evidence/`. See `claude-evidence-index.md` and `claude-codex-handover-ar.md`.
- The archived copies were tried in a new disposable workspace at `b43b29d`. Results are in `evidence/verification/`; what was not tried is listed in the index, section 5.
- **Correction to P2-CP3, row "Races":** the result "Send against reassignment, 14 rounds: 0 unauthorised sends" proves nothing. Every send was refused with 404 and the provider was never called. The queued-message test in the row "Authority change while queued" is valid evidence, but for a message that is already waiting. A send at the exact moment of a reassignment was not tested. No finding or conclusion was based on the faulty rounds alone.
- **Correction to `biz4`:** three output lines came from an earlier helper that dated payments a moment before their request. `biz5` holds the correct result. No report used the wrong lines.
- The 27 earlier files are unchanged, except this one, which was only extended.
