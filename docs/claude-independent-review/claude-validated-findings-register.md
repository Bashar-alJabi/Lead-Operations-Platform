# Claude Validated Findings Register

> **Independent Claude Review — Advisory, Non-Normative, No Implementation Authorization.**

- Date: 2026-12-24. Commit `b43b29d0b2eab0115e861c515fc0906cf7ecfaee`, branch `codex/full-platform-build`.
- This register corrects and extends [claude-findings-register.md](claude-findings-register.md), which is kept unchanged as the phase 1 record. Where the two differ, this file is the current opinion.
- **Evidence labels:** *Executed* = run in a disposable copy with synthetic data. *Code* = follows from the cited lines. *Hypothesis* = plausible, not shown. *External* = provider documentation.
- **Verdicts:** Upheld · Corrected (still a finding, but my statement or advice changed) · Reclassified · Withdrawn · New.
- **Timing:** A before the guided owner review · B before live messaging or integrations · C before production · D can wait · E no implementation recommended.

## 1. Summary

| ID | Subject | Verdict | Severity (phase 1 → now) | Timing |
|---|---|---|---|---|
| 001 | One unknown send outcome stops the whole WhatsApp connection | **Corrected**: defect upheld, my advice was unsafe | High → High | B |
| 002 | Webhook loses a whole batch when one item is unfamiliar | **Upheld and widened** | High → High | B |
| 003 | One failing record blocks everything behind it | **Upheld and widened** to the AI loop | Medium → Medium | B |
| 004 | Request limits use the socket address | **Corrected**: advice needed limits | Medium → Medium | C |
| 005 | AI approvals voided by sender health | **Corrected**: partly documented behaviour | Medium → Medium | B |
| 006 | No notice when a customer replies | Upheld | Medium → Medium | B, owner decision |
| 007 | Raw codes shown to users | Upheld | Medium → Medium | A |
| 008 | No encryption key rotation | Upheld | Medium → Medium | C |
| 009 | No CI, deployment definition or supervision | Upheld | Medium → Medium | C |
| 010 | No retention of operational tables | **Corrected**: growth now measured | Low → Medium at scale | C (policy), D (jobs) |
| 011 | Login protection per address only | **Corrected**: a hard account lock would be harmful | Low → Low | C |
| 012 | Provider rejection reasons collapsed | Upheld | Low → Low | B |
| 013 | Bulk assignment loses partial results | **Corrected**: "continue after any error" was wrong | Low → Low | D |
| 014 | Two machine-dependent tests | Upheld | Low → Low | C, with CI |
| 015 | Pools can exceed the database limit | **Corrected**: measured far below the limit | Low → Informational | C (documentation) |
| 016 | Invalid stored language blanks the page | Upheld | Low → Low | D |
| 017 | Opt-out words not recognised | **Corrected**: an official provider signal exists | Low → Low | B, owner decision |
| 018 | Manual and automatic intake differ | Upheld as a question | Info → Info | E unless the owner decides otherwise |
| 019 | Late staff message fails instead of waiting | **Corrected**: failing is the safer default | Info → Info | D (clearer text) |
| 020 | Rules concentrated in PL/pgSQL | Upheld as an observation | Info → Info | D |
| 021 | Text search cost grows with size | **Corrected** by new measurements | Info → Info | D, at a measured threshold |
| 022 | Recovery rehearsal | **Reclassified**: the main statement was outdated | Info → Info | C (remaining parts) |
| 023 | `semver` advisory | Upheld | Info → Info | D |
| 024 | Manager cannot record a refusal for a shared contact | **Corrected**: executed, narrower rule proposed | Low → Medium before live messaging | B, owner decision |
| 025 | Mid-word breaks in the integrations table | Upheld | Low → Low | D |
| 026 | One manager can complete a bank settlement alone | Upheld as an approved behaviour with an open question | Info → Info | Owner decision |
| 027 | Unusual characters in a message lose the batch | **New** | Medium | B |
| 028 | AI approval and hourly limits work, but no test tried would notice if they broke | **New**, test quality | Low | B |
| 029 | When a session ends, the user stays inside with `AUTH_REQUIRED` | **New** | Medium | A |
| 030 | The local launcher starts no workers | **New**, documented behaviour | Informational | A (preparation) |
| 031 | The Preview environment cannot be rebuilt from the repository | **New** | Low | C |
| 032 | Migrations record no fingerprint and have no lock time limit | **New** | Low | C |
| 033 | The messaging webhook accepts 120 requests per minute per address and 1 MB | **New** | Medium at volume | B |
| 034 | Evidence text of a shared contact is visible to the other branch | **New**, detail of 024 | Low | B, owner decision |
| 035 | A report or search that exceeds its time limit looks like an internal failure | **New** | Low, Medium as data grows | D |
| 036 | A send the provider accepted can be recorded as "unknown" | **New** | Medium | B |

Withdrawn completely: none. Withdrawn in part: the main statement of 022, and one recommendation in each of 001, 011 and 013.

## 2. Corrections to phase 1 statements

| Phase 1 statement | Correct statement | Cause of the error |
|---|---|---|
| "156 of 156 browser tests" | **157 of 157.** `test-e2e/returning-lead-intake.spec.ts:7` creates two scenarios in a loop. Matched by file and full title: 157 listed, 157 passed at least once, none missing. This equals the remediation report | I counted by file and line, which merged the two |
| 022: the last real restore was 2026-11-23, up to migration 248 | A backup of the owner's database was restored on 2026-12-23, before the upgrade to 286, and the synthetic Preview database was restored after all 285 migration files (`docs/audit-remediation-report-ar.md:57,96`, `docs/audit-remediation-progress.md:73`) | I read the runbook and the rehearsal script, not the remediation report |
| 001: "let `WARNING` remain usable" | Unsafe. See 001 below | I did not test the alternative |
| 015: the 160-connection risk | Real only as an upper bound. Measured: 19 to 20 connections idle; 10 used by the API with 500 simulated staff | No load had been run |

## 3. Findings challenged one by one

### CLAUDE-001 — One unknown send outcome stops the whole connection — *Corrected, High*
- **Evidence (executed).** Outage with five queued messages: one provider call, one `UNKNOWN`, four stay `QUEUED`. The connection stays `WARNING` until a successful test send.
- **Counter-example against my own advice (executed).** With `WARNING` treated as usable, the same outage produced five calls and five `UNKNOWN` messages. An unknown message is never resent automatically, so each one becomes manual work. The current stop has real protective value.
- **Second reason.** `WARNING` has two meanings. `src/routes/messaging-setup.ts:168` also uses it, with `SEND_NOT_TESTED`, for a connection that has never sent. That one must stay blocked.
- **Inconsistency (executed).** If the worker crashes after dispatch, the message becomes `UNKNOWN` but the connection stays `CONNECTED`. The same uncertainty has two different effects.
- **Severity.** Stays High: one timeout stops every branch on the connection until a person acts.
- **Safe resolution.** Three separate levels:
  1. *Message:* `UNKNOWN`, held for review, never resent automatically. Unchanged.
  2. *Sender:* a short automatic pause after one unknown outcome. The column `cooldown_until` already exists on sender and connection and already expires by itself for 429 responses.
  3. *Connection:* a longer pause only after repeated unknown outcomes in a short time across senders. One trial message goes first when the pause ends.
  - `SEND_NOT_TESTED` and `AUTH_EXPIRED` stay fully blocked.
- **What must not happen:** automatic resending of unknown messages; clearing the pause from an old delivery event.
- **Verification:** one unknown outcome, then a queued message on another sender is sent; five queued messages in an outage give at most two unknown outcomes; a never-tested connection sends nothing.

### CLAUDE-002 — One unfamiliar item loses the whole batch — *Upheld and widened, High*
- **Evidence (executed, signed payloads).** Each of these returned 400 and stored nothing, including the ordinary message beside it: a message without a phone number; status `played`; a status without `recipient_id`; the field `user_preferences`.
- **External (read 2026-12-24).** [Business-scoped user IDs](https://developers.facebook.com/documentation/business-messaging/whatsapp/business-scoped-user-ids): `from`, `wa_id` and `recipient_id` are omitted for users with a username unless there was phone contact in the last 30 days or they are in the contact book; `from_user_id` is always sent. [Status reference](https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/reference/messages/status) lists `played`. [Webhook overview](https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/overview): anything except 200 is retried for up to 7 days, and payloads may reach 3 MB.
- **Challenge.** Retrying does not help: the same payload is refused each time. The loss is therefore permanent, not delayed.
- **Safe resolution, in order:**
  1. Keep the signature check on the whole body. It must not be relaxed.
  2. Store each item on its own. Anything not understood is stored raw as "needs attention". Return 200 only after storage is committed.
  3. Accept `played` (ranked with or after `read`), and ignore unknown statuses visibly.
  4. Add the business-scoped ID as an optional second identity beside the phone.
- **Identity rules that must hold:** never link by name; link an ID to a contact only when one signed event carries both the ID and the phone, or a member of staff confirms it; the ID is specific to a business portfolio and changes when the person changes number; two contacts claiming one ID go to review, never to an automatic merge.
- **Limit:** which countries already use usernames was not established. The same all-or-nothing style exists in `src/sources/webhook.ts` for lead ads. There, one unknown Page also refuses a batch that carries leads from known Pages (`src/routes/meta-source-webhook.ts`, read only).

### CLAUDE-003 — One failing record blocks everything behind it — *Upheld and widened, Medium*
- **Evidence (executed).** Lead intake: 20 of 20 cycles failed with a forced error. New: one failing AI follow-up stops everything after it in the AI worker, because eleven steps share one error handler (`src/ai-worker.ts`).
- **Where a failure leaves no record:** `src/sources/intake.ts:93`, `src/sources/evaluation.ts:129`, `src/ai/followup-schedule.ts:3,18`. The other processors already use savepoints, bounded attempts and a dead-letter state.
- **Challenge.** I looked for a natural trigger and found none: contact values are validated first. Severity therefore stays Medium.
- **Safe resolution.** Classify before counting:
  - *Infrastructure* (SQLSTATE classes 08, 53, 57, 58, 40 and code 55P03): roll back, wait, do not count against the record. Otherwise a short database outage would push healthy leads into "needs attention".
  - *Anything else:* savepoint, record the failure, increasing delay, and "needs attention" after a small limit.
  - In the AI worker, give each step its own error handling.
- **Verification:** the forced error on one record, then the next three are processed; a database outage of 15 seconds adds no failure counts.

### CLAUDE-004 — Request limits use the socket address — *Corrected, Medium*
- **Challenge.** My advice "a trusted-proxy setting" is dangerous if it simply trusts forwarding headers: anyone could then invent an address and avoid the limits. The setting must name the proxy (address range or exact number of hops) and be off by default.
- **Second challenge.** "Limits keyed by account" can be abused to lock out a colleague. Use increasing delay, not a hard lock (see 011).
- **Verification:** staging behind the real proxy with two clients and forged headers.

### CLAUDE-005 — AI approvals voided by sender health — *Corrected, Medium*
- **Evidence (executed end to end).** Approved while the default sender was `DEGRADED`; the first delivered message set it to `HEALTHY`; the next use returned 409 and the approval showed as outdated. When health returned to the old value the approval became valid again. A display-name change had no effect. A campaign that resolves no sender is not affected.
- **What I corrected.** `docs/ai-runtime-authorization.md` says a change of settings "or availability" voids the approval. So part of this is a documented rule. Health is not named there.
- **Why it still matters.** The approval depends on a value that normal traffic changes by itself, and can silently become valid again without anyone approving. That is neither a stable approval nor a clear stop.
- **Safe resolution.** Keep in the approved fingerprint: sender identity, connection, configuration version, knowledge, model, limits. Take out: momentary health. Check health separately at every use, so a disconnected sender still stops AI at once.
- **What must not happen:** removing the whole sender block from the fingerprint. A different sender must still need a new approval.

### CLAUDE-006 — No notice when a customer replies — *Upheld, Medium, owner decision*
- **Challenge.** A notice for every message would be noise. One notice per conversation until it is opened is enough. The interface already has a 30-second refresh that stops when the page is hidden (`web/src/useVisibleRefresh.ts`) and can be reused for the open conversation.

### CLAUDE-007 — Raw codes shown to users — *Upheld, Medium*
- Keep the code as a small reference for support. Do not reveal whether an account exists. Combine with 029.

### CLAUDE-008 — No key rotation — *Upheld, Medium*
- **Challenge.** After rotation, old backups still need the old key. Rotation without keeping old keys safely would make those backups unreadable. A key store by version is needed, not only a re-encryption command. An external key service is not needed at this size.

### CLAUDE-009 — No CI, deployment definition or supervision — *Upheld, Medium*
- The full stack ran as 16 processes and all of them survived a 15-second database outage (executed). The gap is starting, restarting and watching them, not their behaviour.

### CLAUDE-010 — No retention — *Corrected, Low → Medium at scale*
- **Measured.** About 16 KB per lead with a realistic history: 1.7 GB at 100,000 leads and about 8 GB at 500,000. Provider events are the largest table (about 30%), then messages. See the [scalability report](claude-scalability-capacity-analysis-ar.md).
- **Challenge.** Audit, consent, payment and message history must not be purged for size. Candidates are expired sessions, finished jobs, and the raw text of processed provider events after an agreed period.

### CLAUDE-011 — Login protection — *Corrected, Low*
- A hard lock after failed attempts would let anyone lock a colleague out. Use a growing delay per account, plus a small waiting line in place of immediate refusal when the four password slots are busy.

### CLAUDE-012 — Rejection reasons collapsed — *Upheld, Low*
- Store only the provider's numeric code from a known list. Do not store its free text, which may contain a phone number.

### CLAUDE-013 — Bulk assignment — *Corrected, Low*
- "Report the item and continue" is wrong when the database is failing: every later item would fail too. Stop on infrastructure errors, and return what was done plus "not attempted" for the rest.

### CLAUDE-014 — Machine-dependent tests — *Upheld, Low*
- Needed only when CI is introduced.

### CLAUDE-015 — Connection pools — *Corrected, Low → Informational*
- **Measured.** 19 to 20 connections idle with 16 processes. The API used its full pool of 10 at 500 simulated staff, with no lock waiting. The possible total of 160 remains an upper bound. What remains is documentation: one budget line per process.

- **Tested since:** 10 connections for the server and 3 per worker held 27 connections in total through the 12-minute endurance run.

### CLAUDE-016 — Invalid stored language — *Upheld, Low.* No change.

### CLAUDE-017 — Opt-out words — *Corrected, Low, owner decision*
- **External.** Meta sends a `user_preferences` event when a person stops or resumes marketing messages. It is more reliable than guessing words, and the platform currently rejects it (002).
- **Challenge.** Word matching has false positives ("don't stop"). Match only when the whole message is the word, pause automation and ask a person. Do not change consent automatically from a word.

### CLAUDE-018 — Intake difference — *Upheld as a question.* The difference is defensible. Record it as a decision; no change recommended.

### CLAUDE-019 — Late staff message — *Corrected, Informational*
- Waiting sounds kinder but can send yesterday's answer tomorrow morning, after the conversation has moved on. Failing visibly is the safer default. What is worth improving is the text the author sees.

### CLAUDE-020 — Rules in PL/pgSQL — *Upheld as an observation.* A generated, read-only snapshot of the current schema would help readers. Moving the rules out would remove the protection that stopped my payment tests.

### CLAUDE-021 — Search cost — *Corrected by measurement*
- **What I had wrong.** I described the cost as general growth of text search. The cause is narrower. The search only matches the start of a value, and suitable indexes exist for phone and e-mail. One combined "or" condition across contact, campaign, branch and owner prevents their use.
- **Executed at 1,000,000 leads:** a phone prefix through the existing index takes 0.6 ms; the same condition combined with the owner name takes about 1,850 ms. A search with results stops early and stays fast. A search with no match reads everything.
- **Resolution:** look up each source separately and join the identifiers. The name index must match the normalised form used by the search. No external search engine and no trigram index is needed.
- Thresholds are in the [scalability report](claude-scalability-capacity-analysis-ar.md).

### CLAUDE-022 — Recovery — *Reclassified*
- **Done:** restore of the owner's backup (315 tables, equal row counts, no network) and of the synthetic Preview database.
- **Still open for production:** files in S3-compatible storage; opening encrypted records with the real environment's keys; proxy and TLS; the target infrastructure; a schedule; agreed RPO and RTO; point-in-time recovery.

### CLAUDE-023 — `semver` — *Upheld.* A normal update.

### CLAUDE-024 — Refusal for a shared contact — *Corrected, Low → Medium before live messaging, owner decision*
- **Evidence (executed).** With a shared contact, managers of both branches get 403 for revoking and for do-not-contact. Meanwhile new messages are still accepted (202). When an administrator revokes, a queued message makes no provider call.
- **Why raised.** The delay works against the customer, and sending continues during it.
- **Safe resolution.** Managers may only tighten: neither consent nor do-not-contact may be loosened in the same request. Granting, and lifting do-not-contact, stay with the administrator. The other branch sees that contact stopped, not why.

### CLAUDE-025 — Mid-word breaks — *Upheld, Low.* No change.

### CLAUDE-026 — Bank settlement by one manager — *Upheld as an open question*
- Manual settlement is approved and is not a defect. Alternatives from light to heavy: a daily list of manual confirmations for the administrator; a separate line in reports; a notice to the administrator for each one; a second approver above an amount; a second approver always. See the [owner decisions analysis](claude-owner-decisions-analysis-ar.md).

## 4. New findings

### CLAUDE-027 — Unusual characters lose the batch — *New, Medium, executed*
- **Location:** `src/routes/meta-messaging-webhook.ts` (text stored as received).
- **Observed:** a signed message containing a NUL character or a lone surrogate returns **500** and nothing in the batch is stored. PostgreSQL cannot hold these characters in text.
- **Impact:** the provider retries the same payload for up to 7 days without success.
- **Limit:** whether WhatsApp ever delivers such characters is unknown. Hypothesis on frequency, certain on behaviour.
- **Resolution:** replace these characters before storage and note that it was done. Solve together with 002.

### CLAUDE-028 — AI limits work, but tests would not notice — *New, Low, executed*
- **Method.** 13 guards were broken one at a time in scratch copies. Eleven were noticed by an existing test. Two were not: "approval must match the current configuration" and "hourly request limit".
- **The product is correct today (executed):** with a limit of 2, the third call returned 429 `AI_RUNTIME_BUDGET_REACHED`; with a changed context, 409. The database has no second barrier for the hourly limit.
- **Limit:** seven of the eight test files that use this path were tried. `ai-customer-handoff` was not, because it does not finish on this machine (014).
- **Resolution:** two small tests before AI is allowed on live data.

### CLAUDE-029 — Ended session traps the user — *New, Medium, executed*
- **Location:** `web/src/main.tsx:311-338` checks the session only at start; `web/src/api.ts` treats 401 like any other error.
- **Observed:** after the session ended, five of six pages showed `Error: AUTH_REQUIRED`, one showed nothing wrong, and the sign-in screen never appeared. Reloading the page fixes it.
- **Impact:** sessions last a fixed 12 hours, so every user meets this regularly, often in the middle of work.
- **Resolution:** on 401 with this code, show the sign-in screen with an explanation and keep unsaved text. Do not extend the session silently.

### CLAUDE-030 — The launcher starts no workers — *New, Informational*
- **Location:** `docs/runbook.md` states it; `scripts/local-platform.mjs` starts only the API and the interface.
- **Effect on a guided review:** exports, imports, notifications and messages stay in a waiting state. This can look like a fault. Start the needed workers for the review, or tell the reviewer.

### CLAUDE-031 — Preview cannot be rebuilt from the repository — *New, Low*
- `scripts/local-platform.mjs` needs `.local/preview/compose.yaml`, `docker.env`, `config.json` and an existing volume. None is tracked, and the runbook says to restore a copy if lost. The secrets are rightly not tracked; the Compose file holds the structure and could be.

### CLAUDE-032 — Migration runner — *New, Low*
- `scripts/migrate.ts` records only file name and time. An edited old migration is not noticed. There is no lock or statement time limit, so a migration waiting for a table would block users. Each file runs in one transaction, so indexes cannot be built without blocking writes.
- **Challenge.** The one-transaction rule is good for safety and should stay as the default. Add a fingerprint, a lock time limit, and an explicit exception for large indexes.

### CLAUDE-033 — Webhook capacity — *New, Medium at volume, code and external*
- 120 requests per minute per address, and 1 MB per request (`src/app.ts:134`). One outgoing message normally produces three status events. If the provider sends each in its own request from one address, about 35 to 40 outgoing messages per minute reach the limit; the rest get 429 and arrive late. Behind a proxy, all provider traffic shares one address (004).
- Meta asks for capacity of three times outgoing plus one times incoming traffic ([throughput](https://developers.facebook.com/documentation/business-messaging/whatsapp/throughput)).
- **Limit:** how Meta groups events and how many addresses it uses is unknown, so the 35 to 40 figure is an estimate for the worst case.
- **Resolution:** a separate, much higher limit for this route, and 3 MB. The signature check stays the main protection.

### CLAUDE-034 — Shared contact evidence — *New, Low, executed*
- A manager of another branch can read the consent evidence text written by the first branch. It may contain details of that branch's customer relation. Owner decision together with 024.

### CLAUDE-035 — A slow report looks like a failure — *New, Low, Medium as data grows, executed*
- **Location:** `src/routes/analytics.ts` and the lead list set `statement_timeout`; `src/app.ts:177` turns the resulting error (`57014`) into `500 INTERNAL_ERROR`.
- **Observed:** on large synthetic data, organization-wide analytics and a lead search without a match hit the 8-second limit. The administrator sees a general failure, and trying again repeats the same expensive work.
- **Challenge:** the limit itself is right. It protects the database and must stay.
- **Resolution:** a separate code and a sentence that suggests a shorter period or one branch. Other parts of the project already recognise `57014` (`src/bulk-actions.ts:28`).

### CLAUDE-036 — An accepted send can be recorded as "unknown" — *New, Medium, executed*
- **Location:** `src/messaging/inbound-events.ts:110` and `src/messaging/send-worker.ts:288` to 304.
- **Cause.** Two pieces of work lock the same two rows in opposite order. Handling an incoming message locks the sender, then the connection (`FOR SHARE OF s,ic`). Recording a finished send locks the connection, then updates the sender. When both happen at the same moment on one sender, PostgreSQL stops one of them.
- **Observed (12-minute endurance run, stub provider).** 10 deadlocks. In 5 the incoming side was stopped, and it retried without harm. In the other 5 the send side was stopped, and those are exactly the 5 messages out of 1,490 that ended as `UNKNOWN`. The provider had accepted all of them.
- **Effect.** The provider's answer, including its message identifier, is lost, and nothing retries the saving step. The sender waits up to 60 seconds. The message becomes "unknown". Staff then receive `409 SEND_OUTCOME_UNKNOWN` in that conversation until a manager or administrator records a review (`src/routes/conversations.ts:198`). Later delivery reports cannot repair it, because they are matched by the lost identifier. There was no duplicate send, but a person who writes the message again would create one.
- **Challenge.** The project had already found a related deadlock, fixed it, and written down the rule "connection first" (`docs/messaging-performance.md`). Incoming-message handling was not brought into line. The project's load test handles all incoming messages before it sends any, so it cannot show this. My own earlier tests missed it for the same reason.
- **Resolution.**
  1. Lock the connection first in incoming-message handling. I tested this in a scratch copy by swapping the order in that one query, with heavy incoming traffic and the same settings for both runs, 100 seconds each:

     | | Original order | Connection first |
     |---|---|---|
     | Deadlocks | 18 | 0 |
     | Accepted sends whose answer was lost | 7 | 0 |
     | Replies sent, of those written | 340 of 391 | 407 of 407 |
     | Other effects | 41 still waiting after 75 s, 4 refused because an earlier outcome was unknown, 3 webhook requests answered 500 | none |

  2. Also repeat the saving step, and only that step, after a deadlock or serialization error. It contains no provider call, so repeating it cannot send twice.
  3. Bring the other places into line: `src/routes/conversations.ts:336`, and the database functions in migrations 154, 204 and 254 that lock the sender first. I read these and did not observe a deadlock from them.
- **Verification:** incoming and outgoing messages at the same time on the same senders, with no deadlock in the database log and no `UNKNOWN` message.

## 5. What was tested and held

These attempts to break the platform failed, which is evidence in its favour.

| Attempt | Result |
|---|---|
| 24,354 writes and 5,098 reads aimed at another branch's or organization's data | No write succeeded, no foreign data returned |
| Consent withdrawn, do-not-contact, reassignment or author deactivated while a message waits | 0 provider calls in each case |
| Six workers on one sender | 16 accepted, 16 sent, none twice |
| Ten sends with one key | One message |
| 12 assignments on one version | One success, 11 clear conflicts |
| Six payment events at once, and one event six times | One payment, one enrolment |
| Late `failed` or `expired` after payment | No change |
| Payment amount check removed from the code | The database itself refused the payment |
| Every half hour of 2027 in six time zones, for follow-up times | No wrong conversion. Missing and repeated clock-change times are refused with their own codes |
| Full stack for 12 minutes, with the database killed for 20 seconds | No accepted message lost, none sent twice, steady memory, clean stop. It exposed CLAUDE-036 |
| 3,150 sends and 4,000 incoming messages, with forced memory clean-up | Memory in use stopped changing (11.9 and 7.3 MB) after the first 1,300 and 2,000 messages |
| Database killed for 15 seconds under 16 processes | All survived; ready 1.4 seconds after restart |

**Known by design, worth knowing:** several paid links for one lead create several enrolments. The schema states this. Reports that count enrolments count payments, not people.

## 6. Limits

- Nothing was tested against a live provider, behind a proxy, or with the owner's data.
- 160 read routes could not be tested for isolation because no synthetic data existed for them.
- 37 of 54 findings from the earlier audit were not rechecked one by one.
- The consent withdrawal test showed one narrow case: a withdrawal during the provider call cannot recall that one message. This is unavoidable.
