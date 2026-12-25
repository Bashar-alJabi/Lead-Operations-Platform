import { createHash } from 'node:crypto';
import { HttpError } from '../security.js';
import { providerEventId, type DeliveryStatus } from './delivery-events.js';

// Largest authenticated body Meta documents, and the largest single item kept in full.
export const webhookBodyLimit = 3 * 1024 * 1024;
const itemLimit = 256 * 1024;
const maxDepth = 40;

type Json = Record<string, unknown>;
export type WebhookItem = { eventId: string; senderExternalId: string | null; participant: string | null;
  payload: Json; state: 'RECEIVED'|'NEEDS_ATTENTION'|'IGNORED'; failureCode: string | null } & (
  { kind: 'DELIVERY_STATUS'|'INBOUND_MESSAGE'|'CONTACT_PREFERENCE' } | { kind: 'UNRECOGNIZED' });

const isObject = (value: unknown): value is Json => !!value && typeof value === 'object' && !Array.isArray(value);
const text = (value: unknown, max: number): string | null =>
  typeof value === 'string' && value.length > 0 && value.length <= max ? value : null;
const phone = (value: unknown): string | null =>
  typeof value === 'string' && /^[1-9]\d{7,14}$/.test(value) ? `+${value}` : null;
const providerUser = (value: unknown): string | null =>
  typeof value === 'string' && /^[A-Za-z0-9._-]{3,160}$/.test(value) ? value : null;
function providerTime(value: unknown): string | null {
  if (typeof value !== 'string' || !/^\d{10,11}$/.test(value)) return null;
  const epoch = Number(value);
  return epoch < 946684800 || epoch > 4102444800 ? null : new Date(epoch * 1000).toISOString();
}

// PostgreSQL refuses NUL and unpaired surrogates in jsonb. One such character must not refuse the whole callback.
function storable(value: unknown, depth = 0): unknown {
  if (depth > maxDepth) throw new Error('WEBHOOK_ITEM_TOO_DEEP');
  if (typeof value === 'string') return value.toWellFormed().replaceAll('\u0000', '\ufffd');
  if (Array.isArray(value)) return value.map((item) => storable(item, depth + 1));
  if (isObject(value)) return Object.fromEntries(Object.entries(value)
    .map(([key, item]) => [storable(key) as string, storable(item, depth + 1)]));
  return value;
}
// The signed bytes stay identified by size and digest even when the content itself is not kept.
function measure(item: unknown): { bytes: number; sha256: string; content: unknown } {
  let encoded: string;
  try { encoded = JSON.stringify(item) ?? 'null'; }
  catch { return { bytes: -1, sha256: createHash('sha256').update('unserializable').digest('hex'), content: undefined }; }
  const bytes = Buffer.byteLength(encoded);
  const sha256 = createHash('sha256').update(encoded).digest('hex');
  if (bytes > itemLimit) return { bytes, sha256, content: undefined };
  try { return { bytes, sha256, content: storable(item) }; }
  catch { return { bytes, sha256, content: undefined }; }
}

function unrecognized(sender: string | null, code: string, item: unknown, attention: boolean, detail: Json = {}): WebhookItem {
  const { bytes, sha256, content } = measure(item);
  return { kind: 'UNRECOGNIZED', senderExternalId: sender, participant: null,
    eventId: providerEventId('UNRECOGNIZED', [sender ?? '', code, sha256]),
    // Only an item that may hold a customer message or a delivery result keeps its content for review.
    payload: { ...(sender ? { senderExternalId: sender } : {}), ...detail, bytes, sha256,
      ...(attention && content !== undefined ? { item: content } : {}) },
    state: attention ? 'NEEDS_ATTENTION' : 'IGNORED', failureCode: code };
}

const statusNames: Record<string, DeliveryStatus['status']> = {
  sent: 'sent', delivered: 'delivered', read: 'read', played: 'read', failed: 'failed',
};
function deliveryStatus(sender: string, item: unknown): WebhookItem {
  if (!isObject(item)) return unrecognized(sender, 'DELIVERY_STATUS_INVALID', item, true);
  const name = text(item.status, 40);
  if (name && !Object.hasOwn(statusNames, name))
    return unrecognized(sender, 'DELIVERY_STATUS_UNSUPPORTED', item, false, { status: storable(name) });
  const id = text(item.id, 255); const at = providerTime(item.timestamp);
  const recipient = phone(item.recipient_id); const user = providerUser(item.recipient_user_id);
  if (!name || !id || !at || (item.recipient_id !== undefined && !recipient))
    return unrecognized(sender, 'DELIVERY_STATUS_INVALID', item, true);
  const status = statusNames[name]!;
  const code = Array.isArray(item.errors) && isObject(item.errors[0]) ? item.errors[0].code : null;
  const callback = typeof item.biz_opaque_callback_data === 'string'
    && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(item.biz_opaque_callback_data) ? item.biz_opaque_callback_data : null;
  return { kind: 'DELIVERY_STATUS', senderExternalId: sender, participant: recipient,
    eventId: providerEventId('DELIVERY_STATUS', [sender, id, status, at, recipient ?? user ?? '']),
    payload: { senderExternalId: sender, providerMessageId: storable(id), status, providerTimestamp: at,
      ...(user ? { recipientUserId: user } : {}), ...(callback ? { callbackId: callback } : {}),
      ...(Number.isInteger(code) ? { errorCode: code } : {}) },
    state: 'RECEIVED', failureCode: null };
}

function inboundMessage(sender: string, item: unknown, contacts: Json[]): WebhookItem {
  const id = isObject(item) ? text(item.id, 255) : null;
  if (!isObject(item) || !id) return unrecognized(sender, 'INBOUND_ITEM_INVALID', item, true);
  const user = providerUser(item.from_user_id);
  // The phone can be omitted for customers identified by a business-scoped ID. Use only a phone from this signed event.
  const known = user ? contacts.find((contact) => contact.user_id === user) : undefined;
  const participant = phone(item.from) ?? phone(known?.wa_id);
  const { bytes, sha256, content } = measure(item);
  const message = content !== undefined ? content : storable({ id, from: phone(item.from)?.slice(1), from_user_id: user ?? undefined,
    timestamp: text(item.timestamp, 11) ?? undefined, type: text(item.type, 40) ?? undefined });
  return { kind: 'INBOUND_MESSAGE', senderExternalId: sender, participant,
    eventId: providerEventId('INBOUND_MESSAGE', [sender, id]),
    payload: { senderExternalId: sender, message, ...(content === undefined ? { oversized: { bytes, sha256 } } : {}) },
    state: 'NEEDS_ATTENTION', failureCode: 'INBOUND_PROCESSING_NOT_READY' };
}

function contactPreference(sender: string, item: unknown): WebhookItem {
  const at = isObject(item) ? providerTime(String(item.timestamp ?? '')) : null;
  const participant = isObject(item) ? phone(item.wa_id) : null; const user = isObject(item) ? providerUser(item.user_id) : null;
  if (!isObject(item) || !at || (!participant && !user) || item.category !== 'marketing_messages'
    || (item.value !== 'stop' && item.value !== 'resume')) return unrecognized(sender, 'CONTACT_PREFERENCE_INVALID', item, true);
  return { kind: 'CONTACT_PREFERENCE', senderExternalId: sender, participant,
    eventId: providerEventId('CONTACT_PREFERENCE', [sender, participant ?? user!, item.category, item.value, at]),
    payload: { senderExternalId: sender, category: 'marketing_messages', value: item.value, providerTimestamp: at,
      ...(user ? { providerUserId: user } : {}) },
    state: 'RECEIVED', failureCode: null };
}

// Meta batches unrelated events for several customers in one callback. Each item stands alone: a new, malformed or
// oversized item is kept for review and never refuses the customers next to it.
export function parseMessagingWebhook(body: unknown, wabaId: string): WebhookItem[] {
  if (!isObject(body) || body.object !== 'whatsapp_business_account' || !Array.isArray(body.entry) || !body.entry.length)
    throw new HttpError(400, 'WEBHOOK_PAYLOAD_INVALID');
  const items: WebhookItem[] = [];
  const own = body.entry.filter((entry): entry is Json => isObject(entry) && entry.id === wabaId);
  if (!own.length) throw new HttpError(400, 'WEBHOOK_SCOPE_INVALID');
  // Another account's entry is outside this connection. Record that it arrived, never its content.
  for (const entry of body.entry) if (!own.includes(entry as Json))
    items.push(unrecognized(null, 'WEBHOOK_ENTRY_OUT_OF_SCOPE', entry, false));
  for (const entry of own) {
    if (!Array.isArray(entry.changes)) { items.push(unrecognized(null, 'WEBHOOK_CHANGE_INVALID', entry, true)); continue; }
    for (const change of entry.changes) {
      const value = isObject(change) ? change.value : null;
      const field = isObject(change) ? text(change.field, 80) : null;
      if (!field || !isObject(value)) { items.push(unrecognized(null, 'WEBHOOK_CHANGE_INVALID', change, true)); continue; }
      const metadata = isObject(value.metadata) ? value.metadata : {};
      const sender = typeof metadata.phone_number_id === 'string' && /^\d{1,30}$/.test(metadata.phone_number_id)
        ? metadata.phone_number_id : null;
      if (field !== 'messages' && field !== 'user_preferences') {
        items.push(unrecognized(sender, 'WEBHOOK_FIELD_UNSUPPORTED', change, false, { field: storable(field) })); continue;
      }
      if (!sender) { items.push(unrecognized(null, 'WEBHOOK_SENDER_INVALID', change, true)); continue; }
      const contacts = Array.isArray(value.contacts) ? value.contacts.filter(isObject) : [];
      const lists: [unknown, (item: unknown) => WebhookItem, string][] = field === 'messages'
        ? [[value.statuses, (item) => deliveryStatus(sender, item), 'DELIVERY_STATUS_INVALID'],
          [value.messages, (item) => inboundMessage(sender, item, contacts), 'INBOUND_ITEM_INVALID']]
        : [[value.user_preferences, (item) => contactPreference(sender, item), 'CONTACT_PREFERENCE_INVALID']];
      if (lists.every(([list]) => list === undefined)) {
        items.push(unrecognized(sender, 'WEBHOOK_CONTENT_UNSUPPORTED', change, false, { field })); continue;
      }
      for (const [list, parse, code] of lists) {
        if (list === undefined) continue;
        if (!Array.isArray(list)) items.push(unrecognized(sender, code, list, true));
        else for (const item of list) items.push(parse(item));
      }
    }
  }
  if (!items.length) throw new HttpError(400, 'WEBHOOK_PAYLOAD_INVALID');
  return items;
}
