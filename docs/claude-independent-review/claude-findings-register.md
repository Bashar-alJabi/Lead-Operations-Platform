# Claude Findings Register

> **Independent Claude Review — Advisory, Non-Normative, No Implementation Authorization.**

- Reviewed commit: `b43b29d0b2eab0115e861c515fc0906cf7ecfaee`, branch `codex/full-platform-build`.
- Findings 001 to 023 were formed from the implementation before any earlier audit was opened. CLAUDE-024 to CLAUDE-026 were found afterwards, while checking statements for the reports and viewing screenshots. The "Relation to earlier reviews" line was added afterwards, during reconciliation.
- **Evidence levels:** *Reproduced* = executed in a disposable environment with synthetic data. *Code-confirmed* = follows directly from the cited lines. *Suspected* = depends on something not verified.
- **Classes:** defect · risk · operational gap · improvement · test quality · observation.
- No finding authorizes a change. Each suggestion needs separate owner approval.

## Summary

| ID | Title | Severity | Confidence | Class | Evidence |
|---|---|---|---|---|---|
| CLAUDE-001 | One unknown send outcome stops the whole WhatsApp connection | High | High | Defect | Reproduced |
| CLAUDE-002 | Inbound webhook rejects messages without a phone number, with the rest of their batch, and leaves no trace | High (before live messaging) | High on behaviour, medium on timing | Defect / external compatibility | Reproduced |
| CLAUDE-003 | One failing source submission blocks all lead intake behind it | Medium | High on behaviour, medium on trigger | Defect | Reproduced by fault injection |
| CLAUDE-004 | Request limits use the socket address, with no proxy setting | Medium (before production) | High | Risk | Code-confirmed |
| CLAUDE-005 | AI live approvals are voided by routine sender-health changes | Medium | High on hash, medium on intent | Defect or undocumented rule | Reproduced (hash) |
| CLAUDE-006 | A customer reply to a staff-controlled conversation raises no notification and no live refresh | Medium | High | Operational gap | Code-confirmed |
| CLAUDE-007 | Users see raw server codes instead of localized messages | Medium | High | Defect (usability) | Reproduced |
| CLAUDE-008 | No way to rotate the credential encryption key | Medium (before production) | High | Operational gap | Code-confirmed |
| CLAUDE-009 | No tracked CI, deployment definition or process supervision | Medium (before production) | High | Operational gap | Code-confirmed |
| CLAUDE-010 | No retention or purge for operational tables | Low | High | Operational gap | Code-confirmed |
| CLAUDE-011 | Login protection is per address only, and password work shares four slots | Low | High | Risk | Code-confirmed |
| CLAUDE-012 | Provider rejection reasons are collapsed into one code | Low | High | Improvement | Code-confirmed |
| CLAUDE-013 | Bulk assignment loses its partial results on an unexpected error | Low | High | Defect | Code-confirmed |
| CLAUDE-014 | Two tests depend on machine speed or an existing folder | Low | High | Test quality | Reproduced |
| CLAUDE-015 | Default connection pools can exceed PostgreSQL's default limit | Low | Medium | Risk | Code-confirmed |
| CLAUDE-016 | An invalid stored language gives a blank page | Low | High | Defect | Reproduced |
| CLAUDE-017 | Opt-out words from customers are not recognised | Low | High | Improvement | Code-confirmed |
| CLAUDE-018 | Manual and automatic intake treat a cross-branch contact match differently | Informational | High | Owner decision to confirm | Code-confirmed |
| CLAUDE-019 | A staff message that reaches dispatch outside sending hours fails instead of waiting | Informational | High | Owner decision to confirm | Code-confirmed |
| CLAUDE-020 | Business rules are concentrated in PL/pgSQL | Informational | High | Observation | Measured |
| CLAUDE-021 | Lead text search cost grows linearly | Informational | High | Observation | Measured |
| CLAUDE-022 | The recovery rehearsal does not restore the real schema | Informational | High | Improvement | Code-confirmed |
| CLAUDE-023 | One moderate dependency advisory (`semver`) | Informational | High | Observation | `npm audit` |
| CLAUDE-024 | A manager cannot record a refusal for a contact who also has a lead in another branch | Low (before live messaging) | High on behaviour | Owner decision / process gap | Code-confirmed |
| CLAUDE-025 | Words and dates break mid-word in the integrations table | Low | High | Defect (display) | Observed |
| CLAUDE-026 | One manager can set up a bank account, request a transfer and confirm it alone | Informational | High | Owner decision to confirm | Code-confirmed |

---

## CLAUDE-001 — One unknown send outcome stops the whole WhatsApp connection
- **Area:** messaging, availability. **Severity / confidence:** High / High. **Class:** confirmed defect.
- **Location:** `src/messaging/send-worker.ts:343-345` (sets `WARNING`), `:41`, `:164`, `:231` and `src/messaging/policy.ts:19` (require `CONNECTED`); `src/messaging/providers.ts:40-61` (what counts as unknown); `src/messaging/outbound-policy.ts:111,118-121`; only automatic way back: `src/routes/messaging-test-send.ts:166-170`.
- **Expected:** the uncertain message is held for review and other messages continue. `docs/05-messaging-ai-final-architecture.md` §8: failure of one sender or connection must not paralyse others without cause.
- **Observed:** after one `UNKNOWN` on sender A, the connection became `WARNING`. A message already queued for another lead on sender B was no longer picked up. A new send in that conversation returned 409 `PINNED_CONNECTION_NOT_READY` and marked it. A manager's acknowledgement and a later `delivered` callback both left the connection in `WARNING`.
- **Root cause:** a per-message uncertainty is stored as connection-wide state, and dispatch treats `WARNING` as unusable. Identity email and Meta sources accept `WARNING`.
- **Impact:** a single timeout, dropped connection or 5xx from Meta halts sending for every branch and campaign on that connection until someone runs a successful test send.
- **Conditions:** any live connection. An `INTEGRATION_ALERT` is raised, so it is visible.
- **Suggested resolution:** keep the outcome on the message and conversation; let `WARNING` remain usable, or require repeated failures before stopping; clear it on later success.
- **Verification:** integration test: one `UNKNOWN`, then a queued message on another sender must still be claimed and sent.
- **Limitations:** stub provider; real frequency of 5xx/timeouts not measured. `docs/requirement-coverage.md:274` shows the E2E suite was changed to use separate senders after meeting this state.
- **Relation to earlier reviews:** **New.** No earlier audit raised it. Project notes (`docs/requirement-coverage.md:274`, `docs/codex-progress.md:221`) record the symptom only as a test-isolation issue.

## CLAUDE-002 — Inbound webhook rejects messages without a phone number, with the rest of their batch, and leaves no trace
- **Area:** WhatsApp integration, data loss. **Severity / confidence:** High before live messaging / High on behaviour, medium on timing. **Class:** confirmed defect against current provider documentation.
- **Location:** `src/routes/meta-messaging-webhook.ts:46-92` (requires `from` and `recipient_id` as digits; allows only `sent, delivered, read, failed`; one bad item rejects all); identity assumed to be a phone in `src/messaging/inbound-events.ts:37,59,103,108`.
- **Expected:** a correctly signed message is stored, or at least held for review (`docs/05` §9: "persist raw … safely", then "Unmatched/Needs Attention").
- **Observed:** signed message with a phone: 200, stored. Same without `from` but with `from_user_id`: 400, not stored. Batch of one ordinary and one such message: 400, **neither stored**. A `played` status, alone or batched with `delivered`: 400. The connection stayed `CONNECTED` with no failure recorded.
- **Provider facts:** [Meta, business-scoped user IDs](https://developers.facebook.com/documentation/business-messaging/whatsapp/business-scoped-user-ids): once a user adopts a username, `from`/`wa_id` are omitted unless there was contact with that number in the last 30 days or the user is in the contact book. [Status reference](https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/reference/messages/status) lists `played` for voice messages.
- **Root cause:** all-or-nothing parsing and a phone-only identity model.
- **Impact:** customers who write first, or return after 30 days, can be lost without staff knowing; other customers' messages in the batch are lost too if the provider's retries keep failing.
- **Conditions:** live inbound messaging with username adopters. Leads the platform messaged within 30 days are not affected.
- **Suggested resolution:** store each signed item separately, quarantine what cannot be interpreted, ignore unknown statuses, record a visible failure, and plan support for `from_user_id`.
- **Verification:** signed payload tests for no-phone, mixed batch, unknown status and unknown field.
- **Limitations:** the page describes a gradual 2026 rollout; which countries are live was not established. Provider retry behaviour was not verified. The same all-or-nothing style exists in `src/sources/webhook.ts` for lead ads and was not reproduced.
- **Relation to earlier reviews:** **New.** No earlier document mentions usernames, `from_user_id` or `played`.

## CLAUDE-003 — One failing source submission blocks all lead intake behind it
- **Area:** lead intake. **Severity / confidence:** Medium / High on behaviour, medium on trigger. **Class:** confirmed defect.
- **Location:** `src/sources/intake.ts:93-107`; `src/source-retrieval-worker.ts` `intakeTick`. Contrast: `src/imports/intake.ts:111-117` and `src/sources/historical.ts`, which bound failures.
- **Expected:** bounded attempts, then needs-attention, while others continue (`docs/05` §8 "Bounded Retries", "Dead-letter").
- **Observed:** with a database error forced for one contact, 20 of 20 cycles failed; that item and three valid ones behind it stayed `VALIDATED` with 0 attempts.
- **Root cause:** the oldest item is always re-selected and the rollback leaves no failure record.
- **Impact:** new leads stop arriving for that connection, and the loop ends its batch, so other connections can wait too. The worker pulse shows failure.
- **Conditions:** any unexpected non-business error tied to one record. No natural trigger was found.
- **Suggested resolution:** savepoint, failure count, backoff and needs-attention after a cap.
- **Verification:** the fault-injection scenario as a regression test.
- **Relation to earlier reviews:** **New.** Not found in earlier audits.

## CLAUDE-004 — Request limits use the socket address, with no proxy setting
- **Area:** security, deployment. **Severity / confidence:** Medium before production / High. **Class:** risk.
- **Location:** `src/app.ts:128-148` and `src/server.ts` (no `trustProxy`); `src/routes/auth.ts:77` (10 logins per 15 minutes); `src/routes/meta-messaging-webhook.ts` (120 per minute).
- **Expected:** limits apply per real client.
- **Observed:** the default key is the connection's address. Behind a reverse proxy every user shares it.
- **Impact:** the whole company would share 10 logins per 15 minutes, so ten bad attempts by anyone lock everyone out; all API users would share 120 requests per minute. Without a proxy, one office address still shares the login limit. Counters are in memory, so several instances do not share them.
- **Conditions:** deployment behind a proxy. `docs/runbook.md` already asks for this check, but the application offers no setting for it.
- **Suggested resolution:** an explicit trusted-proxy setting, and limits keyed by account plus address.
- **Verification:** staging test with two clients through the real proxy, including forged forwarding headers.
- **Relation to earlier reviews:** **Previously identified, unresolved.** IAM-03 was closed for the local scope and left "production readiness pending" for trusted proxies and shared limits (`docs/final-audit-reverification.md:59,79`). This review adds that the application has no setting for it, and quantifies the effect.

## CLAUDE-005 — AI live approvals are voided by routine sender-health changes
- **Area:** AI authorization. **Severity / confidence:** Medium / High on hash, medium on intent.
- **Location:** `src/ai/effective-context.ts` (`messaging.newConversationSender` includes health and connection status); `src/ai/runtime-authorization.ts:46`; health writers `src/routes/messaging-test-send.ts:171`, `src/messaging/delivery-events.ts:98-99`.
- **Expected:** approval is voided when what was approved changes. `docs/ai-runtime-authorization.md` says "configuration or availability".
- **Observed:** `HEALTHY` and `DEGRADED` give different hashes although both may send. Returning to `HEALTHY` restores the original hash.
- **Impact:** a test send can pause live AI for a campaign until health returns or a Super Admin approves again; an approval granted while `DEGRADED` stops matching at the first delivered message.
- **Suggested resolution:** hash configuration only and check health separately, or document the present behaviour as intended.
- **Verification:** approve, change health only, confirm the approval holds.
- **Limitations:** only the hash was executed, not the full live path.
- **Relation to earlier reviews:** **New.**

## CLAUDE-006 — A customer reply to a staff-controlled conversation raises no notification and no live refresh
- **Area:** daily work. **Severity / confidence:** Medium / High. **Class:** operational gap, not a breach of an explicit requirement.
- **Location:** `src/notifications.ts:5` (event list), `src/messaging/inbound-events.ts:374-376` (attention only when AI controls), `web/src/LeadConversations.tsx` (messages load only on user action).
- **Observed:** no inbound-reply event exists and the open conversation does not poll. The dashboard counter and the "awaiting reply" lead filter do show it, after a manual refresh.
- **Impact:** slower replies and a missed 24-hour WhatsApp window. `docs/03` §71 lists "Conversation needing attention" but does not name this case.
- **Suggested resolution:** owner decision on a notification and a light refresh of the open conversation.
- **Verification:** simulated inbound message while the conversation is open.
- **Relation to earlier reviews:** **New.** Related to UX-07 (automatic refresh reached only the bell), which was resolved for the notification centre and preview; conversations were not covered.

## CLAUDE-007 — Users see raw server codes instead of localized messages
- **Area:** UI, three languages. **Severity / confidence:** Medium / High. **Class:** confirmed usability defect.
- **Location:** `web/src/api.ts` (only 429 is localized), `setError(String(…))` across `web/src/*.tsx`; the server sends the code as message (`src/security.ts:11-13`, `src/app.ts:157-178`).
- **Observed:** a wrong password in Arabic shows `Error: INVALID_CREDENTIALS`. Some panels translate a few codes (`AgentProfileWorkspace`, `BranchTimeWorkspace`, `notification-attention.ts`); most do not. The consent selector shows `UNKNOWN / GRANTED / REVOKED` (`LeadConversations.tsx:559`), and the analytics filters list values such as `AI_WAITING_FOR_LEAD` and `IMPORT_GOOGLE_SHEETS` in Arabic (`AnalyticsWorkspace.tsx:270-271`).
- **Impact:** staff cannot tell what went wrong or what to do, starting at sign-in.
- **Suggested resolution:** one shared code-to-message table with a localized fallback, keeping the code as a small reference.
- **Verification:** test that no `role="alert"` text matches an upper-case code in any language.
- **Relation to earlier reviews:** **New as a general finding.** UX-03 localized campaign status codes only.

## CLAUDE-008 — No way to rotate the credential encryption key
- **Area:** security operations. **Severity / confidence:** Medium before production / High.
- **Location:** `src/credentials.ts` (`keyVersion: 1` written and required); `docs/runbook.md:893` states rotation is not implemented.
- **Impact:** if the key is exposed, all provider credentials must be re-entered by hand, and historical sealed payment evidence cannot be re-encrypted.
- **Suggested resolution:** key ring by version plus a re-encryption command covering every sealed table.
- **Verification:** rotate on a restored copy and open every sealed record.
- **Relation to earlier reviews:** **Previously identified, unresolved.** OPS-03: risk reduced by rehearsal; no rotation path was added.

## CLAUDE-009 — No tracked CI, deployment definition or process supervision
- **Area:** operations. **Severity / confidence:** Medium before production / High.
- **Evidence:** `git ls-files` has no CI workflow, Dockerfile, proxy or service definition; `package.json` defines the API plus 15 separate workers.
- **Impact:** quality gates depend on someone running them; a worker that is not started or not restarted silently stops its function until health is checked.
- **Suggested resolution:** CI for build, types, unit and integration tests; a supervised definition of all processes; alerts from `operation-health`.
- **Verification:** clean-machine deployment rehearsal.
- **Relation to earlier reviews:** **Partly identified before, unresolved.** OPS-01 in `docs/final-requirements-audit.md:114` and OPS-02 (worker pulses added; external supervision still pending).

## CLAUDE-010 — No retention or purge for operational tables
- **Severity / confidence:** Low / High. **Location:** all `DELETE` statements in `src/` concern leases, drafts, exports, imports and captures; none covers sessions, audit, messages, webhook events, notifications or finished jobs.
- **Expected:** `docs/01-domain-model.md:1802` asks that the design support safe archival and retention; `docs/04` §80 leaves the policy to be defined.
- **Impact:** steady growth, and no process for a privacy request. **Suggested resolution:** owner-approved retention policy, starting with expired sessions and finished jobs. **Verification:** purge test preserving audit and financial records. **Limitation:** many tables are deliberately immutable, so this needs design.
- **Relation to earlier reviews:** **New.**

## CLAUDE-011 — Login protection is per address only, and password work shares four slots
- **Severity / confidence:** Low / High. **Location:** `src/security.ts:26-35`, `src/routes/auth.ts:77,113`.
- **Observed:** no per-account counter, so distributed guessing of one account is not slowed; the fifth simultaneous password operation gets 429, whoever sends it.
- **Mitigation present:** argon2id, 12-character minimum, optional authenticator. **Suggested resolution:** per-account backoff and a short queue instead of refusal. **Verification:** concurrent login test.
- **Relation to earlier reviews:** **New detail** beside IAM-03, which covered per-address limits.

## CLAUDE-012 — Provider rejection reasons are collapsed into one code
- **Severity / confidence:** Low / High. **Location:** `src/messaging/providers.ts:47-55`.
- **Observed:** every other 4xx becomes `PROVIDER_SEND_REJECTED`; the provider's own code is discarded.
- **Impact:** staff cannot tell an invalid number from a closed window or a template problem. **Suggested resolution:** store the numeric provider code from an allow-list. **Verification:** adapter tests with sample errors.
- **Relation to earlier reviews:** **New.**

## CLAUDE-013 — Bulk assignment loses its partial results on an unexpected error
- **Severity / confidence:** Low / High. **Location:** `src/routes/lead-workflow.ts:304-313`.
- **Observed:** each lead commits separately, but an error that is not `HttpError` is rethrown, so the caller gets 500 while earlier leads are already reassigned.
- **Impact:** the manager cannot see what changed; versions prevent double changes. **Suggested resolution:** report that item as failed and continue. **Verification:** inject a database error on the third item.
- **Relation to earlier reviews:** **New.**

## CLAUDE-014 — Two tests depend on machine speed or an existing folder
- **Severity / confidence:** Low / High. **Class:** test quality.
- **Location:** `test-integration/ai-customer-handoff.test.ts:188` (lease of 0.1 s; the context check took about 140 ms here, so the worker stopped and the test waited forever); `test/media.test.ts:74` (needs `.local/`).
- **Observed:** with the lease raised to 0.6 s in a scratch copy the test passed in 155 s; the unit test passed once `.local/` existed. Neither shows a product fault.
- **Impact:** false failures and a stuck run on slower machines or a future CI. **Suggested resolution:** a lease above the measured check time plus a timeout; create the folder in the test.
- **Relation to earlier reviews:** **New.** Same family as QA-01 to QA-06; those exact cases were not repeated.

## CLAUDE-015 — Default connection pools can exceed PostgreSQL's default limit
- **Severity / confidence:** Low / Medium. **Location:** `src/db.ts` (`DB_POOL_SIZE`, default 10).
- **Observed:** API plus 15 workers may open up to 160 connections; PostgreSQL's default is 100. The setting is not mentioned in `.env.example` or the documentation.
- **Limitation:** connections open on demand and close after 20 s idle, so this appears only under load. **Suggested resolution:** document a budget per process. **Verification:** load test with all processes.
- **Relation to earlier reviews:** **New.** The earlier audit advised watching connections per worker without giving numbers.

## CLAUDE-016 — An invalid stored language gives a blank page
- **Severity / confidence:** Low / High. **Location:** `web/src/main.tsx:156`.
- **Observed:** with `lop-locale` set to `de`, the page is empty with a script error, and reloading does not help.
- **Conditions:** the application itself only stores valid values, so this needs corrupted or older data. **Suggested resolution:** validate on read. **Verification:** the same browser test.
- **Relation to earlier reviews:** **New.**

## CLAUDE-017 — Opt-out words from customers are not recognised
- **Severity / confidence:** Low / High. **Class:** improvement; no requirement asks for it.
- **Observed:** no handling of messages such as "STOP" or its Arabic/French equivalents in `src/`. Staff must record do-not-contact by hand, and agents cannot.
- **Impact:** compliance and number-quality risk once automated follow-up is live. **Suggested resolution:** owner decision; hold automation and ask for review on such words.
- **Relation to earlier reviews:** **New.**

## CLAUDE-018 — Manual and automatic intake treat a cross-branch contact match differently
- **Severity:** Informational. **Location:** `src/routes/operations.ts:97-108` and `src/sources/intake.ts:49`.
- **Observed:** a manager entering a contact known only to another branch gets a review; automatic intake attaches the new lead to that contact directly. No rule covering this was found in `docs/01`, `docs/02` or `docs/product-decisions.md`.
- **Reading:** the difference is defensible (a person might learn that the contact exists; a worker does not), but it should be a recorded decision.
- **Relation to earlier reviews:** **New question.**

## CLAUDE-019 — A staff message that reaches dispatch outside sending hours fails instead of waiting
- **Severity:** Informational. **Location:** `src/messaging/send-worker.ts:183-190` (only AI follow-ups are deferred).
- **Observed:** a message accepted just before the window closes, then delayed in the queue, is failed. The specification requires the block but does not say wait or fail.
- **Relation to earlier reviews:** **New question.** Deferral of AI follow-ups is documented as approved behaviour.

## CLAUDE-020 — Business rules are concentrated in PL/pgSQL
- **Severity:** Informational. **Measured:** 285 migrations, 993 function definitions and 615 trigger definitions (including replacements); `automation_execution_reason` is redefined nine times.
- **Reading:** this gives strong integrity, and it makes the current rule hard to find and raises the cost of change. **Suggested resolution:** a generated snapshot of the current schema and functions, kept for reading only.
- **Relation to earlier reviews:** **Consistent with earlier remarks** on rules spread between SQL, services and UI.

## CLAUDE-021 — Lead text search cost grows linearly
- **Severity:** Informational. **Measured** on 50,000 synthetic leads, one client, median of four: Super Admin list 3 ms, text search 166 ms, phone search 254 ms, dashboard 96 ms; manager with 12,500 leads 45–72 ms; agent with 2,500 leads 11–17 ms.
- **Reading:** adequate at this size. An 8 s `statement_timeout` protects the database. Concurrency and large message or payment volumes were not measured.
- **Relation to earlier reviews:** **New measurement** beside PERF-01/02.

## CLAUDE-022 — The recovery rehearsal does not restore the real schema
- **Severity:** Informational. **Location:** `scripts/rehearse-recovery.ts` (synthetic fixture table).
- **Reading:** the runbook records a real restore exercise on 2026-11-23 up to migration 248; the repository is now at 286. **Suggested resolution:** repeat on the current schema and define schedule, RPO and RTO.
- **Relation to earlier reviews:** **Related to OPS-03**, whose rehearsal used synthetic data.

## CLAUDE-023 — One moderate dependency advisory
- **Severity:** Informational. `npm audit`: 1 moderate, 0 high, 0 critical: `semver` 7.8.5 through `fastify` 5.12.8 (slow regular expression). No path from user input to it was identified. **Suggested resolution:** normal dependency update.
- **Relation to earlier reviews:** **New.** The earlier audit recorded no advisories at its date.

## CLAUDE-024 — A manager cannot record a refusal for a contact who also has a lead in another branch
- **Area:** consent, compliance. **Severity / confidence:** Low, to settle before live messaging / High on behaviour. **Class:** owner decision, process gap.
- **Location:** `src/routes/messaging-consent.ts:18-19` (`editable`) and `:52-55` (403 `CONTACT_SHARED_ACROSS_BRANCHES`); screen text in `web/src/LeadConversations.tsx:557-570`.
- **Expected:** a request to stop contact can be recorded promptly by the staff who receive it. No rule on this case was found in `docs/00` to `docs/06`, `docs/product-decisions.md` or the role guides.
- **Observed:** consent is one record per contact for the whole organization. When the contact has a lead in another branch, a manager can neither grant nor revoke, and cannot set do-not-contact. Agents never can. Only a Super Admin can. The screen explains that the contact is shared.
- **Root cause:** one permission covers both granting, where the restriction is sensible, and refusing, where it delays the customer.
- **Impact:** until a Super Admin acts, the sending policy still sees the old consent for that contact in every branch.
- **Mitigation present:** staff can take control of the conversation in their own branch, which stops the assistant there.
- **Suggested resolution:** owner decision: let a manager record a refusal or do-not-contact for any contact in their scope, and keep granting restricted.
- **Verification:** manager test on a shared contact: revoke accepted, grant refused, other branch blocked from sending.
- **Limitations:** read from code; not executed. No existing test names this rule.
- **Relation to earlier reviews:** **New.** Adds to CLAUDE-017.

## CLAUDE-025 — Words and dates break mid-word in the integrations table
- **Area:** UI. **Severity / confidence:** Low / High. **Class:** confirmed display defect.
- **Location:** `web/src/style.css:6` (`.panel{overflow-wrap:anywhere}` is inherited by table cells); `web/src/IntegrationCatalog.tsx:138-142` (ten columns, raw provider code).
- **Expected:** columns keep whole words; the table container scrolls when needed.
- **Observed** at 1366 px: in French, a heading is split as `Périmètr / e`, the date as `24/12/202 / 6` and the provider as `META_WHAT / SAPP_CLOU / D`. In Arabic the provider code is split and the last column touches or passes the visible edge.
- **Root cause:** this wrapping rule lets the browser shrink a column below its longest word. Stated from the style rule and the result; a change was not tried.
- **Impact:** harder to read; no function is lost.
- **Suggested resolution:** use normal wrapping inside tables and show a readable provider name (see CLAUDE-007).
- **Verification:** view the page at 1366 px in three languages.
- **Limitations:** other wide tables were not checked one by one.
- **Relation to earlier reviews:** **New.**

## CLAUDE-026 — One manager can set up a bank account, request a transfer and confirm it alone
- **Severity:** Informational. **Class:** approved behaviour with an open control question.
- **Location:** `src/routes/bank-transfers.ts:88-92` (create account), `:132` (request), `:237-291` (confirm); no rule comparing requester and approver was found in `src/` or `migrations/`.
- **Observed:** manual confirmation is accepted from a manager or Super Admin who enters the bank transaction details and declares `bankVerified`. This creates the payment and the enrollment. No document is attached and no second person is required.
- **Approved part:** `docs/03-integrations-ui-requirements.md:1501` lists approved manual bank settlement as a proof type. The control question (one person or two) is not addressed there.
- **Controls present:** agents cannot confirm; amount, currency, account and reference must match; a bank transaction can be used once; earlier or conflicting evidence goes to review; actor, session, reason and time are kept.
- **Impact:** a wrong or dishonest confirmation by one manager would count as revenue and enrollment, and would be found only by checking against the bank.
- **Suggested resolution:** owner decision: accept, require a second approver above an amount, or report manual confirmations separately for reconciliation.
- **Verification:** if a second approver is chosen, test that the requester cannot confirm.
- **Relation to earlier reviews:** **New question.**

---

# Reconciliation with earlier reviews

Earlier audits were opened only after the findings above were written.

| Group | Result in this review |
|---|---|
| **New** | 001, 002, 003, 005, 006, 007, 010, 011 (detail), 012, 013, 014, 015, 016, 017, 018, 019, 021, 023, 024, 025, 026 |
| **Previously identified, still unresolved** | 004 (IAM-03), 008 (OPS-03), 009 (OPS-01/OPS-02) |
| **Related to earlier remarks** | 020, 022 |
| **Regressions** | None found among the 17 earlier items checked below |

## Earlier findings checked again

The remediation matrix lists 54 findings. I checked the ones below individually; the rest were not re-verified one by one.

**How to read "Resolved":** the corrected rule is present in the current code at the cited place. Except where a test run is named, this is code reading, not a repeat of the original failing scenario.

| Earlier finding | Check made here | Result |
|---|---|---|
| LIF-01 round robin | `src/routing.ts`, routing tests | Resolved |
| LIF-02 empty required multi-select | `src/fields.ts:99-103` turns an empty list into no value; migration 283 treats `[]` as missing at close | Resolved |
| LIF-03 follow-up owner | `src/human-follow-ups.ts:8-16` accepts only the lead owner or a branch manager | Resolved |
| LIF-04 invalid phone matching | `src/contacts.ts` requires E.164 | Resolved for new records; review of old records remains with the owner |
| LIF-05 repeated manual request | request receipt in `src/routes/operations.ts` | Resolved |
| LIF-08 archived leads in follow-ups | `src/human-follow-ups.ts:9` and dashboard scope | Resolved |
| LIF-10 invited agent routed | `credential_state='READY'` in `src/routing.ts:85` | Resolved |
| FIN-01 pending payment count | `src/payments/visibility.ts` handles links without expiry | Resolved |
| FIN-03 approval link hidden | `src/payments/link-intent.ts` `url_available` condition | Resolved |
| FIN-05 premature close | `src/payments/confirmation-worker.ts:48-56` retries | Resolved |
| AIM-01 unknown answer notice | `src/ai/customer-handoff.ts` | Resolved |
| AIM-04 one message clearing another's alert | per-message evidence in `src/messaging/delivery-events.ts` | Resolved |
| AIM-06 AI authentication failure | `recordInferenceAuthenticationFailure` callers | Resolved |
| SEC-01 cache headers | `src/app.ts:138-141` | Resolved |
| CFG-02 unusable currency at activation | `src/payments/readiness.ts` | Resolved |
| UX-07 notification refresh | `useVisibleRefresh` in centre and preview | Resolved |
| QA-01 fingerprint test | unit suite executed | Resolved |
| QA-05 real ClamAV | no scanner available here | Not re-verified |
| All other earlier findings | only whatever the executed test suites happen to cover | Not individually re-verified |

## Owner decisions respected and not reported as defects

REM-01 to REM-08, C-01, L-07, L-08, UI-01, UI-02, UX-01, MSG-01, FIN-07, DEC-05, NOT-02, LD-01, LD-11, and the deferred items NEXT-01 to NEXT-04.
