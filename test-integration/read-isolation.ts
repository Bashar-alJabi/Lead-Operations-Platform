import { subscribe, unsubscribe } from 'node:diagnostics_channel';
import { randomBytes } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app.js';
import { createDatabase } from '../src/db.js';
import { sha256 } from '../src/security.js';

type Owner = { branch: string | null; agent: string | null };
type Item = { id: string; kind: string; parents: string[]; owners: Owner[] };
type Person = { id: string; role: 'SUPER_ADMIN' | 'MANAGER' | 'AGENT'; branch: string | null; cookie: string };

/**
 * Asks every GET route of the platform for records that exist, first as somebody who may read them and then as people
 * from another branch or with other customers. Reports every answer that carries a record of somebody else.
 * New routes are included by themselves. A route without data in this database counts as not reached.
 */
export async function readIsolation(url: string) {
  process.env.APP_ORIGIN ??= 'http://127.0.0.1:5173';
  process.env.CREDENTIAL_ENCRYPTION_KEY ??= randomBytes(32).toString('hex'); // saved secrets stay closed; only the answers matter here
  const db = createDatabase(url), routes = new Set<string>(), lists = new Set<string>();
  const collect = (message: unknown) => (message as { fastify: FastifyInstance }).fastify.addHook('onRoute', ({ method, url: path }) => {
    if ([method].flat().includes('GET') && path.startsWith('/api/')) (path.includes(':') ? routes : lists).add(path);
  });
  subscribe('fastify.initialization', collect);
  const app = await buildApp(db, { logger: false, globalRateLimitMax: 1e9 }).finally(() => unsubscribe('fastify.initialization', collect));
  try {
    const people: Person[] = [];
    for (const user of await db<{ id: string; role: Person['role']; branch: string | null }[]>`SELECT id, role, branch_id AS branch FROM user_account WHERE active`) {
      const token = randomBytes(32).toString('hex');
      await db`INSERT INTO user_session(user_id, token_hash, expires_at) VALUES (${user.id}, ${sha256(token)}, now() + interval '1 hour')`;
      people.push({ ...user, cookie: `lop_session=${token}` });
    }
    // A payment keeps the branch that earned it when its customer moves, so it belongs to the customer's branch and to its own.
    const items = await db<Item[]>`
      WITH customer AS (SELECT l.id, l.contact_id, jsonb_build_object('branch', l.branch_id, 'agent', l.assigned_agent_id) AS owner FROM lead l),
      talk AS (SELECT c.id, c.lead_id, l.owner FROM conversation c JOIN customer l ON l.id = c.lead_id),
      place AS (SELECT id, jsonb_build_object('branch', id, 'agent', NULL) AS owner FROM branch)
      SELECT id, 'lead' AS kind, '{}'::uuid[] AS parents, jsonb_build_array(owner) AS owners FROM customer
      UNION ALL SELECT contact_id, 'contact', '{}', jsonb_agg(owner) FROM customer GROUP BY contact_id
      UNION ALL SELECT id, 'conversation', ARRAY[lead_id], jsonb_build_array(owner) FROM talk
      UNION ALL SELECT m.id, 'message', ARRAY[t.id], jsonb_build_array(t.owner) FROM conversation_message m JOIN talk t ON t.id = m.conversation_id
      UNION ALL SELECT f.id, 'follow-up', ARRAY[l.id], jsonb_build_array(l.owner) FROM follow_up f JOIN customer l ON l.id = f.lead_id
      UNION ALL SELECT p.id, 'payment link', ARRAY[l.id], jsonb_build_array(l.owner) FROM payment_link_intent p JOIN customer l ON l.id = p.lead_id
      UNION ALL SELECT p.id, 'bank transfer', ARRAY[l.id], jsonb_build_array(l.owner) FROM bank_transfer_request p JOIN customer l ON l.id = p.lead_id
      UNION ALL SELECT s.id, 'submission', '{}', jsonb_build_array(p.owner) FROM source_submission s JOIN place p ON p.id = s.branch_id
      UNION ALL SELECT c.id, 'campaign', '{}', jsonb_build_array(p.owner) FROM campaign c JOIN place p ON p.id = c.branch_id
      UNION ALL SELECT c.id, 'connection', '{}', jsonb_build_array(p.owner) FROM integration_connection c JOIN place p ON p.id = c.branch_id
      UNION ALL SELECT u.id, 'employee', '{}', jsonb_build_array(p.owner) FROM user_account u JOIN place p ON p.id = u.branch_id
      UNION ALL SELECT id, 'branch', '{}', jsonb_build_array(owner) FROM place`;
    // Records with the most work attached come first: they are the likeliest to fill an answer.
    const attached = new Map<string, number>();
    for (const parent of items.flatMap(({ parents }) => parents)) attached.set(parent, (attached.get(parent) ?? 0) + 1);
    items.sort((a, b) => (attached.get(b.id) ?? 0) - (attached.get(a.id) ?? 0));
    const known = new Map(items.map((item) => [item.id, item])), kinds = [...new Set(items.map(({ kind }) => kind))];
    const may = (person: Person, { owners }: Item) => person.role === 'SUPER_ADMIN' || owners.some(({ branch, agent }) => branch === person.branch && (person.role === 'MANAGER' || !agent || agent === person.id));
    // An unassigned customer is not an agent's to read either.
    const customers = new Set(['lead', 'contact', 'conversation', 'message', 'follow-up', 'payment link', 'bank transfer']);
    // A branch keeps its own record of what it did with a customer who later moved on. Only the audit list shows it.
    const moved = new Set((await db<{ key: string }[]>`SELECT DISTINCT a.branch_id || ' ' || l.id AS key FROM audit_log a JOIN lead l ON a.target_id = l.id::text WHERE a.branch_id <> l.branch_id`).map(({ key }) => key));
    const reads = (person: Person, item: Item) => may(person, item) && !(person.role === 'AGENT' && customers.has(item.kind) && !item.owners.some(({ agent }) => agent === person.id));

    let address = 0;
    const ask = (person: Person, path: string) => { address += 1; return app.inject({ method: 'GET', url: path, headers: { cookie: person.cookie }, remoteAddress: `10.${address >> 16 & 255}.${address >> 8 & 255}.${address & 255}` }); };
    const empty = (value: unknown): boolean => !value || value === '0' || (typeof value === 'object' && Object.values(value).every(empty));
    const content = (answer: Awaited<ReturnType<typeof ask>>) => answer.statusCode === 200 && !(/json/.test(String(answer.headers['content-type'])) && empty(answer.json()));
    const strangers = (person: Person, body: string, asked: string) => [...new Set(body.match(/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}/g) ?? [])]
      .flatMap((id) => { const item = known.get(id); return item && !['employee', 'branch'].includes(item.kind) && !asked.includes(id) && !reads(person, item)
        && !(asked === '/api/audit-events' && person.role === 'MANAGER' && moved.has(`${person.branch} ${id}`)) ? [item] : []; });
    const fill = (route: string, item: Item) => {
      const names = route.match(/:\w+/g)!;
      if (names.length === 1) return route.replace(names[0]!, item.id);
      return names.length === 2 && item.parents[0] ? route.replace(names[0]!, item.parents[0]).replace(names[1]!, item.id) : null;
    };

    const leaks: string[] = [], reached: string[] = [];
    const admin = people.find(({ role }) => role === 'SUPER_ADMIN')!, staff = people.filter(({ role }) => role !== 'SUPER_ADMIN');
    async function check(route: string): Promise<void> {
      let found = false;
      for (const kind of kinds) {
        const all = items.filter((item) => item.kind === kind);
        let fits = false, filled: Item | undefined;
        for (const [index, item] of all.entries()) {
          const path = fill(route, item);
          if (!path || index >= (fits ? 12 : 2)) break;
          for (const person of [admin, staff.find((one) => reads(one, item))]) {
            const answer = person && await ask(person, path);
            if (answer?.statusCode === 200) fits = true;
            if (answer && content(answer)) { filled = item; break; }
            // The administrator is asked first. Not found means the route is about another kind of record.
            if (answer?.statusCode === 200 || answer?.statusCode === 404) break;
          }
          if (filled) break;
        }
        if (!filled) continue;
        found = true;
        for (const item of [filled, ...all.filter((one) => one !== filled).slice(0, 3)]) {
          const path = fill(route, item)!, others = staff.filter((person) => !reads(person, item));
          const sample = [others.find(({ role }) => role === 'MANAGER'), others.find((one) => one.role === 'AGENT' && one.branch === item.owners[0]?.branch), others.find((one) => one.role === 'AGENT' && one.branch !== item.owners[0]?.branch)];
          for (const person of [...sample, staff.find((one) => reads(one, item))]) {
            if (!person) continue;
            const answer = await ask(person, path);
            if (!content(answer)) continue;
            // Employees and settings of one's own branch are open to an agent only where the route allows it; another branch never is.
            if (!may(person, item) || (customers.has(item.kind) && !reads(person, item))) leaks.push(`${person.role} ${path} (${item.kind})`);
            for (const stranger of strangers(person, answer.body, path)) leaks.push(`${person.role} ${path} shows the ${stranger.kind} ${stranger.id}`);
          }
        }
      }
      if (found) reached.push(route);
    }
    const waiting = [...routes][Symbol.iterator]();
    await Promise.all(Array.from({ length: 8 }, async () => { for (const route of waiting) await check(route); }));
    for (const route of lists) {
      const answers = await Promise.all(staff.map(async (person) => ({ person, answer: await ask(person, route) })));
      const filled = answers.filter(({ answer }) => content(answer));
      if (filled.length) reached.push(route);
      for (const { person, answer } of filled) for (const stranger of strangers(person, answer.body, route)) leaks.push(`${person.role} ${route} shows the ${stranger.kind} ${stranger.id}`);
    }
    // The same question about an answer the administrator may read: the check has to notice other people's customers.
    const everything = (await ask(admin, '/api/leads')).body;
    return { leaks, reached, routes: routes.size + lists.size, noticed: strangers(staff.find(({ role }) => role === 'AGENT')!, everything, '').length };
  } finally { await app.close(); await db.end(); }
}
