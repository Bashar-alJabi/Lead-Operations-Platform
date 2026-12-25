import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { activities, activityLine } from '../web/src/activity-text.js';
import { auditActions, auditKnown, auditTargetKnown, auditTargetText, auditText } from '../web/src/audit-text.js';

const files = (directory: string): string[] => readdirSync(directory, { withFileTypes: true }).flatMap((entry) =>
  entry.isDirectory() ? files(join(directory, entry.name)) : [join(directory, entry.name)]);
const sources = [...files('src'), ...files('migrations')].map((file) => readFileSync(file, 'utf8'));

/** The values of one INSERT, separated at the commas outside quotes and brackets. */
function values(text: string): string[] {
  const list: string[] = [];
  let depth = 0, quoted = false, current = '';
  for (const char of text) {
    if (char === "'") quoted = !quoted;
    if (!quoted && char !== "'") {
      if ('([{'.includes(char)) depth++;
      if (')]}'.includes(char) && depth-- === 0) break;
      if (char === ',' && depth === 0) { list.push(current.trim()); current = ''; continue; }
      if (depth === 0 && /\sFROM$/.test(current)) { current = current.replace(/\sFROM$/, ''); break; }
    }
    current += char;
  }
  return [...list, current.trim()];
}
function recorded(table: string, column: string): Set<string> {
  const found = new Set<string>();
  for (const text of sources) for (const match of text.matchAll(new RegExp(`INSERT INTO ${table}\\s*\\(([^)]*)\\)\\s*(?:VALUES\\s*\\(|SELECT\\s)`, 'g'))) {
    const index = match[1]!.split(',').map((name) => name.trim()).indexOf(column);
    const value = values(text.slice(match.index + match[0].length))[index] ?? '';
    // Inside a condition only the results are stored; what it compares with is something else.
    const stored = /\bCASE\b/.test(value) ? [...value.matchAll(/(?:THEN|ELSE)\s*'([A-Z][A-Z0-9_]*)'/g)] : [...value.matchAll(/(?<!===\s*)'([A-Z][A-Z0-9_]{2,})'/g)];
    for (const literal of stored) found.add(literal[1]!);
  }
  return found;
}

test('every recorded audit action can be searched for and read in three languages', () => {
  const actions = recorded('audit_log', 'action');
  assert.ok(actions.size > 200);
  for (const text of sources) for (const call of text.matchAll(/\b(?:audit|exportAudit|importAudit|importResultAudit|reviewAudit|auditWorkerEvent)\([^;]{0,260}/g))
    for (const literal of call[0].matchAll(/(?<!(?:===|\w:)\s*)'([A-Z]+(?:_[A-Z]+){1,}_?)'/g)) actions.add(literal[1]!);
  const missing = [...actions].filter((action) => action.endsWith('_') ? !auditActions.some((known) => known.startsWith(action)) : !auditActions.includes(action));
  assert.deepEqual(missing, []);
  assert.equal(new Set(auditActions).size, auditActions.length);
  for (const locale of ['ar', 'en', 'fr'] as const) {
    // Two actions with the same words could not be told apart in the search list.
    assert.equal(new Set(auditActions.map((action) => auditText(action, locale))).size, auditActions.length);
    for (const action of auditActions) {
      assert.ok(auditKnown(action), action);
      const words = auditText(action, locale);
      assert.doesNotMatch(words, /_|[A-Z]{4,}/, action);
      if (locale === 'ar') assert.match(words, /[؀-ۿ]/, action);
    }
  }
  for (const type of recorded('audit_log', 'target_type')) assert.ok(auditTargetKnown(type), type);
  assert.equal(auditText('CAMPAIGN_AGENT_SET', 'en'), 'Campaign agent · set');
  assert.equal(auditText('LEAD_REASSIGNED', 'fr'), 'Prospect · agent responsable modifié');
  assert.equal(auditText('SOMETHING_NEWER', 'en'), 'Something newer');
  assert.equal(auditTargetText('CAMPAIGN', 'ar'), 'الحملة');
});

test('every lead event reads as a sentence with its people and details', () => {
  const events = recorded('lead_activity', 'event_type');
  assert.ok(events.size > 25);
  assert.deepEqual([...events].filter((event) => event.endsWith('_')
    ? !Object.keys(activities).some((known) => known.startsWith(event)) : !Object.hasOwn(activities, event)), []);
  const base = { id: 1, created_at: '2026-01-01T00:00:00Z', system_actor: false };
  assert.deepEqual(activityLine({ ...base, event_type: 'LEAD_REASSIGNED', actor_name: 'Mona', from_name: 'Ali', to_name: null,
    detail: { from: 'a', to: null, reason: 'Holiday cover' } }, 'en'), { title: 'Responsible agent changed', detail: 'Ali → Unassigned · Holiday cover', actor: 'Mona' });
  assert.deepEqual(activityLine({ ...base, event_type: 'LIFECYCLE_CHANGED', system_actor: true, detail: { from: 'OPEN', to: 'CLOSED' } }, 'ar'),
    { title: 'تغيّرت حالة العميل المحتمل', detail: 'مفتوح ← مغلق', actor: 'المنصة تلقائيًا' });
  assert.equal(activityLine({ ...base, event_type: 'LIFECYCLE_CHANGED', detail: { source: 'AUTOMATION', from: 'OPEN', to: 'CLOSED' } }, 'en').title, 'Lead closed by an automation rule');
  // Someone from another branch acted: say so without naming the person. Unknown: say nothing at all.
  assert.equal(activityLine({ ...base, event_type: 'NOTE_ADDED', actor_name: null, detail: { text: 'Call after 5' } }, 'en').actor, 'Someone outside the branch');
  assert.deepEqual(activityLine({ ...base, event_type: 'NOTE_ADDED', actor_name: null, system_actor: null, detail: { text: 'Call after 5' } }, 'en'),
    { title: 'Internal note', detail: 'Call after 5', actor: '' });
  assert.equal(activityLine({ ...base, event_type: 'AI_CUSTOMER_SEND_BLOCKED', system_actor: true, detail: { reason: 'OUTSIDE_SENDING_WINDOW' } }, 'en').detail.includes('_'), false);
});
