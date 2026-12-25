# Review Coverage

> **Independent Claude Review — Advisory, Non-Normative, No Implementation Authorization.**

Reviewed commit: `b43b29d0b2eab0115e861c515fc0906cf7ecfaee`. Coverage is stated by area; it is not a claim that every line was read.

**Legend**
- **Inspected** — the main code was read closely.
- **Executed** — behaviour was run in a disposable environment.
- **Partial** — some files or paths were read, others were not.
- **Not reviewed** — no conclusion should be drawn.

## Areas

| Area | Status | Notes |
|---|---|---|
| Instructions and decisions (`AGENTS.md`, `README.md`, `docs/product-decisions.md`) | Inspected | |
| Specifications `docs/00`, `02` to `06` | Inspected | Relevant sections of `05` in full |
| `docs/01-domain-model.md` | Partial | Middle part not read |
| Sign-in, sessions, roles, authenticator | Inspected, executed | |
| Lead intake: manual, webhook, Meta, historical | Inspected, executed | |
| File import (CSV/Excel) | Inspected, executed | Two scanner cases need a real ClamAV |
| Routing and assignment | Inspected, executed | |
| Leads, search, bulk actions, follow-ups | Inspected, executed | |
| Contacts and identity review | Inspected, executed | Old ambiguous records in the owner's data not examined |
| Branch transfer | Inspected, executed | Route and main guards read (migration 254); no new finding. Its browser test passed |
| Messaging: send, receive, policy, templates | Inspected, executed | Stub provider only |
| Media storage and scanning | Inspected, executed | S3 and real scanning not run |
| Customer assistant, handoff, follow-up, approval | Inspected, executed | Stub provider only |
| AI simulation, knowledge assets | Partial | Internals not read closely |
| Copilot and operations assistant | Inspected, executed | |
| Automation | Partial, executed | Classification logic not read closely |
| Payments: Stripe, PayPal, confirmation, state | Inspected, executed | Stub providers only |
| Payments: Alma, payment-method routes, bank worker | Inspected, executed | Read after the register was written; no new finding |
| Payments: bank transfer routes | Partial, executed | Account creation and confirmation read; conflict and source screens not |
| Notifications | Inspected, executed | |
| Export and Google Sheets export | Inspected, executed | Google capture and picker only partly read |
| Analytics and dashboards | Inspected, executed | Totals not recomputed independently |
| Database migrations | Partial, executed | All applied to an empty database; only selected files read |
| Web: shell, sign-in, dashboard, lead search, conversations | Inspected, executed | |
| Web: most setup screens | Partial | Looked at in the browser; code not read closely |
| Local launcher scripts | Not reviewed | Docker was stopped and was not started |
| Performance | Partial | One client, 50,000 synthetic leads; no concurrency |

## Checks executed

| Check | Result |
|---|---|
| Backend build, web type check, web build | Passed |
| Unit tests | 230 of 231. The remaining one needs a `.local/` folder; its file passed 6 of 6 once the folder existed |
| `scripts/*.test.mjs` | 3 of 3 |
| Migrations on an empty PostgreSQL 18 database | Passed |
| Integration tests, 110 files | 108 passed unchanged. `lead-imports` 22 of 24 (needs ClamAV). `ai-customer-handoff` stops as written on this machine; it passed in a scratch copy with only the test lease changed |
| Browser tests (Edge) | All 156 tests passed at least once, over several runs. Eight of them failed first in runs I had set up badly, then passed when run alone; see below |
| Visual walk, three roles | 120 page views: 80 light (Arabic and French at 1366 px, English at 1366 px, Arabic at 390 px) and 40 dark (Arabic at 1366 px, English at 390 px) |
| Dependency audit | 1 moderate, 0 high, 0 critical |
| Targeted reproductions | Findings 001, 002, 003, 005 (hash only), 007, 014, 016 |

## Browser test failures and their causes
- I ran up to four browser suites at once to save time. Three notification tests exceeded their 60-second limit under that load (one of them in three runs). Alone, they took 25, 8 and 5 seconds.
- Five import tests failed in my extra copies of the project. The import parser may only read its own `node_modules`, and in those copies that folder was a link to another place. All five passed in the normal copy.
- These were faults of my setup. No browser failure was traced to the product.
- The tests were not run in one uninterrupted pass.

## Limits of the visual walk
- Main navigation pages only; most dialogs and nested tabs were not walked.
- Contrast was measured on solid backgrounds; text over gradients was judged by eye on a few screenshots.
- In the first walk my script pressed the wrong button, so its "dark" views were light. They are counted as light, and dark mode was run again.
- One dark-walk case (Super Admin) was marked failed by the runner after its pages were captured: a second run I started too early deleted the shared trace folder. This was my scheduling mistake, not a product fault.
- One 404 response appeared once in the manager's dark walk. Its address was not captured and it did not recur in the other walks. It is unexplained.
- No real screen reader and no physical phone were used.

## Not verified at all
- Any live provider: WhatsApp, Meta, Stripe, PayPal, Alma, a bank, OpenAI, Google, SMTP.
- Behaviour behind a reverse proxy, TLS, several application instances, or S3.
- Restoring a real backup, or the owner's Development and Preview environments.
- The owner's existing data. No owner database, `.env` or `.local/` was read.
- Penetration testing. The security part is a code review with local checks.

## Method notes
- Findings 001 to 023 were written before any earlier audit was opened.
- 17 of 54 earlier findings were checked again, mostly by reading the current code.
- Facts about WhatsApp usernames come from Meta's public documentation, retrieved with an automated reading tool. The pages should be re-read before implementation.

---

# Phase 2 coverage

Same commit. The tables above are the phase 1 record and stay as written, with one correction.

**Correction:** the browser suite has **157** scenarios, not 156. All 157 passed at least once. One file creates two scenarios in a loop at the same line, and I had counted them as one.

## Areas whose coverage changed

| Area | Phase 1 | Phase 2 | Notes |
|---|---|---|---|
| Concurrency, races, idempotency | Partial | Executed | Assignment, sending, payment events, repeated keys, parallel workers |
| Authority changes while work is waiting | Not reviewed | Executed | Consent, do-not-contact, reassignment, deactivation, session revocation |
| Isolation between branches and organizations | Partial | Executed | 5,098 reads and 24,354 writes. 160 read routes had no synthetic data |
| Worker failure, starvation, crash recovery | Partial | Executed | Forced faults, database kill, crash after dispatch |
| Payment order and ambiguous outcomes | Partial | Executed | Stripe path with a stub provider. PayPal and Alma order not repeated |
| Webhook payload variants | Partial | Executed | Messaging webhook. The lead-ads webhook was read only |
| AI simulation and knowledge workers | Partial | Inspected | Leases, retries, authority checks read |
| AI approval and limits | Hash only | Executed | End to end with a stub provider |
| Local launcher and environment definitions | Not reviewed | Inspected | Not started. Docker resources on the machine were not inspected |
| Frontend data loading and ended session | Partial | Inspected, executed | 53 components listed; the most relevant unguarded ones read |
| Test quality | Not reviewed | Executed | 13 guards broken one at a time; a sample, not a coverage figure |
| Repository structure, hygiene, dependencies | Partial | Inspected | |
| Time zones and clock changes | Not reviewed | Executed | Follow-up times only. Sending hours covered by existing tests, not extended |
| Performance and load | Partial | Executed | 10,000 to 1,000,000 leads, up to 500 simulated staff, one machine |
| Hosting, prices | Not reviewed | Researched | Public pages, 2026-12-24 |
| SaaS readiness | Not reviewed | Inspected | Study only |
| Endurance and memory | Not reviewed | Executed | 12 minutes for the full stack. Leak check with forced clean-up on the send and incoming paths only |
| Incoming and outgoing messages at the same time | Not reviewed | Executed | Found CLAUDE-036. The other places with the same lock order were read, not provoked |

## Still not verified
- Any live provider, a reverse proxy, TLS, S3, or a virtual server.
- Two API processes under load at the same time.
- Large imports and exports under load, and backup under load.
- A full disk. Not tried, because it could harm the owner's machine.
- Key rotation, because the function does not exist.
- 37 of 54 earlier audit findings were not rechecked one by one.
- Docker containers, images and volumes on the owner's machine.
- Operation over weeks or months.

---

# Phase 3 coverage

Same commit. The tables above stay as written.

| Area | Coverage | Notes |
|---|---|---|
| Business lifecycle, about 65 situations | Executed | Small disposable company, simulated WhatsApp and AI |
| Simulated month | Executed | 42 calendar days, 4 branches, 28 agents, 2,701 leads. Accelerated: not evidence of continuous running |
| Analytics and money, recalculated independently | Executed | 13,591 + 19,671 comparisons, 0 differences left. Three roles, filters, drill-down, exports, clock-change days, transferred leads, empty periods |
| Figures on screen against data received | Executed | 5 combinations of role and language, both report views |
| Pages and tabs of the three roles | Executed | Built interface in Edge, month data |
| Daily workflows with clicks counted | Executed | Shortest path I found. No real staff took part |
| Returning-customer setting | Executed | Separate small run. The month had it off |
| Card, PayPal and Alma payments in business scenarios | Partial | Card payments only as prepared records in the analytics set. Earlier phases executed the Stripe and PayPal paths with stubs |
| Meta lead forms, Google import and export, files | Not repeated | Web forms and manual entry were used in Phase 3 |
| Provider documentation | Read 2026-12-24 | Automated reading. Some PayPal and Microsoft pages did not open. No live account |
| Accessibility | Not audited | Only incidental observations |
| Acceptance guides | Written from the screens seen | Not tried by the owner. The owner's Preview was not opened |

## Still not verified after Phase 3
- Any live provider, real bank, real staff behaviour or continuous month.
- Whether a customer's first message counts as permission. Needs the provider or a legal adviser.
- The effect of the OpenAI limits on a real model.
- Items listed as not verified in Phase 2 that this phase did not touch.
