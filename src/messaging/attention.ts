// These reasons only record that nobody, or only the assistant, was handling the conversation, or that a message could
// not leave in its chosen form. A person who takes control answers them. An unconfirmed send, a failed delivery and a
// doubt about the customer, the number or a changed template are different: they stay until they are reviewed or checked.
const answeredByPerson = new Set(['NO_HUMAN_CONTROLLER', 'LEAD_UNASSIGNED', 'AI_PROCESSING_NOT_READY', 'AI_CUSTOMER_CONTEXT_TOO_LARGE',
  'AI_QUEUE_BACKPRESSURE', 'AI_HUMAN_HANDOFF_REQUESTED', 'AI_CUSTOMER_SEND_BLOCKED', 'AI_FOLLOWUP_EXHAUSTED', 'AI_RUNTIME_APPROVAL_REVOKED',
  'AI_INITIAL_CONTACT_BLOCKED', 'CUSTOMER_STOPPED_CONTACT', 'CUSTOMER_STOP_REQUEST']);
// A template changed at the provider after the message was written keeps its approved manager review.
const template = (reason: string) => reason.startsWith('TEMPLATE_') && reason !== 'TEMPLATE_CHANGED';

// An open stop request returns by itself while it waits for a manager's decision (migration 295).
export const answeredByHumanControl = (reason: string | null): boolean => reason !== null && (answeredByPerson.has(reason) || template(reason));

// A request to stop that is not clear holds back automated contact only. Staff may ask the customer what they meant.
export const staffMayAnswer = (reason: string | null): boolean => reason === 'CUSTOMER_STOP_REQUEST';

// Every human send checks these conditions again, so a cause that has gone must not keep the conversation closed to staff.
export const recheckedOnHumanSend = (reason: string | null): boolean => reason !== null && (template(reason)
  || reason.startsWith('PINNED_') || reason === 'PARTICIPANT_CHANGED' || reason === 'CONNECTION_SENDER_MISMATCH'
  || reason === 'CUSTOMER_STOPPED_CONTACT' || staffMayAnswer(reason));
