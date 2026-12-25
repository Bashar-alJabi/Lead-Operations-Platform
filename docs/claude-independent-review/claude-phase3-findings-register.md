# Claude Phase 3 Findings Register

> **Independent Claude Review — Advisory, Non-Normative, No Implementation Authorization.**

- Date: 2026-12-24. Commit `b43b29d0b2eab0115e861c515fc0906cf7ecfaee`, branch `codex/full-platform-build`.
- Continues [claude-validated-findings-register.md](claude-validated-findings-register.md) (001–036). Existing ids keep their numbers. New ids start at 037.
- **Evidence labels:** *Observed* = seen in a disposable copy with synthetic data. *Calculated* = worked out independently from raw records. *Code* = follows from the cited lines. *Provider docs* = official documentation read on 2026-12-24. *Estimate* and *Unverified* are marked as such.
- **Classes:** *Defect* = contradicts an approved rule or its own purpose. *Shortcoming* = works as built, costs the business time or clarity. *Decision* = needs the owner. *Integration risk* = needs a check with the provider.
- **Timing:** A before the guided owner review · B before live messaging or integrations · C before production · D can wait.

## 1. Summary

| ID | Subject | Class | Severity | Timing |
|---|---|---|---|---|
| 037 | Permission to message a customer cannot be recorded when the customer arrives | Shortcoming, decision | High | B |
| 038 | Stopping a campaign, even to edit it, stops staff from answering existing customers | Defect | High | B |
| 039 | Some conversations stay blocked, with no visible way out | Defect | High | B |
| 040 | Matching incoming messages: avoidable volume and a hidden workplace | Shortcoming, decision | Medium | B |
| 041 | The reply screen does not say in advance that a reply is impossible, or who can help | Shortcoming | Medium | A |
| 042 | Waiting customers: no waiting time, and some are in no dashboard card | Defect | Medium | B |
| 043 | "Overdue follow-ups" includes leads that are already closed | Shortcoming, decision | Medium | C |
| 044 | Nothing warns staff before they ask a customer to pay twice | Shortcoming, decision | Medium | C |
| 045 | A new agent inherits the response time of the previous one | Decision | Medium | C |
| 046 | The lead activity log shows codes, without who or what | Shortcoming | Low | C |
| 047 | OpenAI limits do not suit reasoning models | Integration risk | Medium | B |
| 048 | Alma payment notice uses a method Alma now marks deprecated | Integration risk | Low | D |

No finding concerns a wrong total. All 33,262 comparisons between independent calculations and the platform ended with no difference; see [claude-analytics-financial-accuracy-ar.md](claude-analytics-financial-accuracy-ar.md).

## 2. New findings

### CLAUDE-037 — Permission to message cannot be recorded at intake

- **Observed:** a customer writes first on WhatsApp. The agent's reply is refused with `CONSENT_REQUIRED` until a manager or Super Admin opens the lead and types status, source and evidence. Agents get 403.
- **Code:** the only writer is `src/routes/messaging-consent.ts`. Web forms, Meta forms, manual entry and file imports have no field for it, and there is no bulk action. Every send requires it (`src/messaging/outbound-policy.ts:157`).
- **Month:** 2,292 manual recordings attempted, about 19 per manager per weekday, 21 refused because the contact is shared. 1,526 replies refused. 172 of 193 first messages by the AI assistant blocked.
- **Approved rule:** permission is required (`docs/00-comprehensive-functional-concept.md:722`, `docs/05-messaging-ai-final-architecture.md:251`). The requirement is not questioned. What is missing is a way to capture it where it is given.
- **Provider docs:** WhatsApp requires permission before a business starts contact, and lets the business reply inside the 24-hour window. The pages read do not state whether a customer's own first message counts as permission.
- **Business effect:** first replies depend on a manager being at the desk. Automatic first contact hardly works.
- **Needs:** owner decision 7 on what counts as evidence.

### CLAUDE-038 — Stopping a campaign silences staff

- **Observed:** after `deactivate`, existing customers can still write, but staff get 409 `MESSAGING_NOT_ACTIVE`. Messages waiting to go out become FAILED. No manager alert. Payment requests and confirmations still work.
- **Code:** `src/messaging/outbound-policy.ts:100` checks the campaign status for every sender.
- **Aggravating:** name, routing, conversion and time zone can only be changed after stopping the campaign (`src/routes/campaigns.ts:342`, `DEACTIVATE_CAMPAIGN_BEFORE_EDIT`, observed). An ordinary edit therefore interrupts all its conversations.
- **Approved rule:** `docs/02-business-rules-permissions.md:353` and following: after deactivation no new leads arrive the usual way, and managing earlier leads stays possible.
- **Month:** 1,714 replies refused. A campaign that ended on day 27 left 103 open leads whose customers nobody could answer.
- **Related, not a defect:** web forms sent during a stop are refused and not stored (`src/sources/generic-intake.ts:46`). 35 visitors in six days left no trace for the manager. Owner decision 9.

### CLAUDE-039 — Conversations that stay blocked

- **Observed triggers:**
  1. A manager removes the owner, then assigns another agent. The new agent gets 409 `LEAD_UNASSIGNED`.
  2. An employee leaves while the campaign is stopped. Leads go to review. The manager hands them out. Follow-ups move, conversations stay blocked.
  3. A first message by the AI assistant was blocked (`AI_INITIAL_CONTACT_BLOCKED`), and permission was recorded later.
  4. A waiting message passed the 24-hour limit (`TEMPLATE_REQUIRED`).
- **Tried without success:** the customer writes again, agent or manager takes over, "open conversation", acknowledgement through the API (400, no button). Only closing the conversation, opening a new one and waiting for the customer to write works.
- **Code:** reassignment moves only conversations still held by the previous owner (`migrations/261_preserve_uncertain_dispatch_on_reassignment.sql:52`, `migrations/258_staff_deactivation_work.sql:125`). The lists of clearable reasons are in `src/routes/conversations.ts:25` and `:201`.
- **Approved rule:** `docs/02-business-rules-permissions.md:526-555`: reassignment and staff departure must not leave a conversation in an invalid state.
- **Works correctly:** direct reassignment from one agent to another, and departure while the campaign is active.
- **Month end:** 170 conversations blocked by trigger 3, 16 by trigger 4, 3 by trigger 1.

### CLAUDE-040 — Matching incoming messages

- **Observed:** a message that cannot be tied to one conversation waits for a manager. That rule is approved. In the month it applied to 3,051 of 13,618 messages (22%).
- **Avoidable part:** closing or archiving a lead leaves its conversation live. A later message from the same customer then finds "several conversations". Of 2,075 such messages, 844 came when the customer had only one open lead (*Calculated*).
- **A setting helps:** "returning contact" in the campaign's AI behaviour policy reopens a closed lead or conversation automatically. Tested, works. It is off by default, sits under AI settings, and is easy to miss. The simulated month had it off, which raised the load.
- **Hidden workplace:** the queue is under Integrations, messaging setup, connection details. The dashboard has no count of it. The other way in is one notification per message; the test manager had 2,419 unread.
- **Works correctly:** a reply that quotes one of our messages is matched without help. No message was lost.
- **Needs:** owner decision 8.

### CLAUDE-041 — The reply screen does not warn

- **Observed in the browser:** without permission, after 24 hours, with a stop request, or in a stopped campaign, the message box is open. After writing and pressing send, the agent sees `Error: CONSENT_REQUIRED`, `Error: TEMPLATE_REQUIRED`, `Error: DO_NOT_CONTACT` or `Error: MESSAGING_NOT_ACTIVE`. In blocked conversations the box is absent and the text is only "needs review by the team".
- **Wrong direction:** the agent reads that only the highest administrator can edit the permission of a shared contact, even when the contact is not shared and the branch manager can (`web/src/LeadConversations.tsx:567`). The permission status is at the bottom of the page as `UNKNOWN` or `GRANTED`.
- Extends CLAUDE-007 (raw codes).

### CLAUDE-042 — Waiting customers

- **Observed:** the card "customers waiting for a reply" counts correctly for conversations held by a person. The list behind it has no waiting time and no such order. For one agent the customer who had waited longest (34 days) was 47th of 48.
- **Blind spot:** a conversation that waits for a person but has no controller is in neither card (`src/lead-query.ts:6-16`). 21 open leads at month end: 0 in "waiting for a reply", 1 in "handover". They do appear under the filter "needs review". Automatic reopening (040) creates exactly this state.

### CLAUDE-043 — Overdue follow-ups of closed leads

- **Observed:** the dashboard card showed 149 leads with overdue follow-ups at month end. 78 of those leads are closed. Archiving stops follow-ups, closing does not, and the closing step does not mention them.
- The approved documents describe archiving (`docs/product-decisions.md`), not closing. Owner decision 8.

### CLAUDE-044 — Asking a customer to pay twice

- **Observed (a):** a second open request for the same lead and amount is accepted without a warning. Both can be confirmed, giving two payments and two enrollments. Several requests can be legitimate, so refusing them would be wrong.
- **Observed (b):** after a paid lead moves to another branch, the new branch's manager sees no payment and can send a new request. Hiding the record is an approved rule (`docs/02-business-rules-permissions.md:1127`). The missing piece is any sign that a protected record exists. Owner decision 12.

### CLAUDE-045 — Inherited response time

- **Observed:** an agent who answers minutes after receiving a colleague's lead is measured from the customer's old message. Test: 144 hours for a prompt answer. Month: 33 inherited first answers averaged 216.9 hours as counted, 24.0 hours since the agent received the lead (*Calculated*).
- The definition follows `docs/performance-routing.md:9`. The document does not mention handover. The figure also feeds performance-based distribution. Owner decision 11.

### CLAUDE-046 — Lead activity log

- **Observed:** most lines read like `BANK_TRANSFER_REQUESTED` or `LEAD_REASSIGNED` with a time only. The answer from the server already contains the person and the details (`web/src/LeadWorkflow.tsx:189`). The organisation audit log is complete, but filtering needs exact action codes and record ids.
- Assignment history does show names and reasons.

### CLAUDE-047 — OpenAI limits

- **Code:** the output limit defaults to 1,024 tokens (allowed up to 16,384), the wait is 20 seconds, and no reasoning effort is sent (`src/ai/inference-provider.ts`). Every 429 answer is treated as temporary.
- **Provider docs:** the limit includes hidden reasoning, and OpenAI advises reserving at least 25,000 tokens at first. Exhausted credit or spending limits also answer 429 and do not recover by retrying. `gpt-5` family and `o3` were retired on 11 December 2026; `gpt-4o` and `gpt-4.1` follow on 14 January 2027.
- **Unverified:** the real effect. Needs one test per chosen model with the owner's account.

### CLAUDE-048 — Alma notice

- **Code:** `src/routes/payment-notifications.ts:169` handles Alma's GET notice, treats it as unsigned, and re-reads the payment from Alma before trusting it. That is safe.
- **Provider docs:** Alma marks this method deprecated in favour of signed POST webhooks, still in beta. No end date found. The docs describe `custom_data` as text while the code sends an object: check in the sandbox.

## 3. Earlier findings: what Phase 3 adds

| ID | Addition |
|---|---|
| 001 | One timeout on day 17 made 37 other waiting staff messages fail. After the repair, conversations somebody had tried to use stayed blocked until "open conversation" was pressed. Untouched ones worked. Still High |
| 006 | Confirmed as important: the reply reaches the agent only through the dashboard count |
| 007 | Also filter values in Analytics (`OPEN`, `AI_ACTIVE`), roles, permission states, and the refusals in 041 |
| 017 | Agents who read "stop" cannot record it (403). Managers tried 407 times in the month; 98 attempts were refused (see 024) |
| 024, 034 | 98 stop requests and 21 permissions refused to branch managers because the contact is shared. The Super Admin must act |
| 026 | Unchanged. All 213 confirmations worked as designed |
| 036 | Not seen in the month. The simulation did not try to provoke it, so this is not evidence of a fix |

## 4. Suspicions I tested and withdrew

- Follow-ups become ownerless after "unassign, then assign". They move correctly.
- Totals differ for leads moved between branches. 84 differences came from my own reference, which did not model the approved rule on protected records.
- The month's refusals `LEAD_NOT_OPEN` (7,251), the rejected acknowledgement (2,575) and 404 answers came from my simulated staff, not from the platform.
- Money missing on screen. My reader had joined neighbouring numbers.
- Bank transfer dated before the request is refused. That is approved decision DEC-05, so it is not a defect. Its practical effect is in owner decision 10.

## 5. Limits

Synthetic data, simulated WhatsApp and AI providers, one machine. No live provider, no real bank, no real staff behaviour. Rates of returning customers, closing and answering are my assumptions, so counts show mechanisms, not a forecast.
