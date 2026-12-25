import { useEffect, useMemo, useRef, useState } from 'react';
import { auditActions, auditTargetText, auditText } from './audit-text.js';
import { stateText } from './state-text.js';

type Api = <T>(path: string, options?: RequestInit) => Promise<T>;
type Person = { id: string; name: string; email: string; branch_id: string | null };
type Filters = { branchId: string; actorId: string; targetId: string; action: string; from: string; through: string };
type AuditEvent = {
  id: string; createdAt: string; action: string; targetType: string; targetId: string | null;
  branchName: string | null; actorId: string | null; actorName: string | null; systemActor: boolean;
  lifecycleChange: { from: string; to: string } | null;
};
type AuditPage = { items: AuditEvent[]; nextBefore: string | null };
const initialFilters: Filters = { branchId: '', actorId: '', targetId: '', action: '', from: '', through: '' };
const emptyPage: AuditPage = { items: [], nextBefore: null };
const uuidInput = '[0-9a-fA-F]{8}(-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}';
const labels = {
  ar: {
    branchId: 'الفرع', all: 'جميع الفروع', actorId: 'الموظف', targetId: 'معرّف السجل', action: 'الإجراء',
    everyone: 'جميع الموظفين', actionHint: 'اكتب كلمة واختر من القائمة', unknownAction: 'اختر إجراءً من القائمة.',
    sameRecord: 'كل أحداث هذا السجل', samePerson: 'كل أحداث هذا الموظف', clear: 'مسح البحث', morePeople: 'موظفون آخرون', peopleError: 'تعذّر جلب أسماء الموظفين. ما زال بإمكانك البحث بالحقول الأخرى.', code: 'الرمز',
    from: 'من تاريخ (UTC)', through: 'حتى تاريخ شامل (UTC)', search: 'بحث في سجل التدقيق', more: 'أحداث أقدم',
    loading: 'جارٍ جلب أحداث التدقيق…', error: 'تعذّر جلب أحداث التدقيق.', empty: 'لا توجد أحداث تطابق البحث.',
    time: 'الوقت', scope: 'النطاق', actor: 'الفاعل', target: 'السجل', system: 'النظام', user: 'مستخدم', organization: 'المؤسسة',
  },
  en: {
    branchId: 'Branch', all: 'All branches', actorId: 'Person', targetId: 'Record ID', action: 'Action',
    everyone: 'Everyone', actionHint: 'Type a word and choose from the list', unknownAction: 'Choose an action from the list.',
    sameRecord: 'All events for this record', samePerson: 'All events by this person', clear: 'Clear search', morePeople: 'More people', peopleError: 'The list of people could not be loaded. You can still search with the other fields.', code: 'Code',
    from: 'From date (UTC)', through: 'Through date (UTC)', search: 'Search audit log', more: 'Older audit events',
    loading: 'Loading audit events…', error: 'Audit events could not be loaded.', empty: 'No audit events match the search.',
    time: 'Time', scope: 'Scope', actor: 'Actor', target: 'Record', system: 'System', user: 'User', organization: 'Organization',
  },
  fr: {
    branchId: 'Agence', all: 'Toutes les agences', actorId: 'Personne', targetId: 'Identifiant de la ressource', action: 'Action',
    everyone: 'Tout le monde', actionHint: 'Saisissez un mot puis choisissez dans la liste', unknownAction: 'Choisissez une action dans la liste.',
    sameRecord: 'Tous les événements de cette ressource', samePerson: 'Tous les événements de cette personne', clear: 'Effacer la recherche', morePeople: 'Autres personnes', peopleError: 'La liste des personnes n’a pas pu être chargée. Les autres champs restent utilisables.', code: 'Code',
    from: 'À partir du (UTC)', through: 'Jusqu’au inclus (UTC)', search: 'Rechercher dans le journal', more: 'Événements précédents',
    loading: 'Chargement des événements…', error: 'Impossible de charger les événements d’audit.', empty: 'Aucun événement ne correspond à la recherche.',
    time: 'Date', scope: 'Périmètre', actor: 'Auteur', target: 'Ressource', system: 'Système', user: 'Utilisateur', organization: 'Organisation',
  },
};

export function AuditWorkspace({ api, locale, organizationAccess, branches }: {
  api: Api; locale: keyof typeof labels; organizationAccess: boolean; branches: { id: string; name: string }[];
}) {
  const t = labels[locale];
  const [draft, setDraft] = useState<Filters>(initialFilters);
  const [applied, setApplied] = useState<Filters>(initialFilters);
  const [page, setPage] = useState<AuditPage>(emptyPage);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState(false);
  const [people, setPeople] = useState<{ items: Person[]; next: string | null; failed: boolean }>({ items: [], next: null, failed: false });
  const [action, setAction] = useState('');
  const actionField = useRef<HTMLInputElement>(null);
  // People search by what an action is called; the stored code is still accepted.
  const actions = useMemo(() => auditActions.map(code => ({ code, words: auditText(code, locale) }))
    .sort((a, b) => a.words.localeCompare(b.words, locale)), [locale]);
  const call = useRef(0);

  async function read(filters: Filters, cursor?: string) {
    const id = ++call.current;
    setBusy(true);
    setError(false);
    if (!cursor) {
      setApplied(filters);
      setPage(emptyPage);
    }
    const query = new URLSearchParams();
    for (const [key, value] of Object.entries(filters)) if (value.trim()) query.set(key, value.trim());
    if (cursor) query.set('before', cursor);
    try {
      const response = await api<AuditPage>('/api/audit-events?' + query);
      if (id === call.current) setPage(current => ({
        items: cursor ? [...current.items, ...response.items] : response.items, nextBefore: response.nextBefore,
      }));
    } catch {
      if (id === call.current) {
        setPage(emptyPage);
        setError(true);
      }
    } finally {
      if (id === call.current) setBusy(false);
    }
  }

  async function loadPeople(cursor?: string) {
    try {
      const next = await api<{ items: Person[]; nextCursor: string | null }>('/api/users?limit=100' + (cursor ? '&cursor=' + encodeURIComponent(cursor) : ''));
      setPeople(current => ({ items: cursor ? [...current.items, ...next.items] : next.items, next: next.nextCursor, failed: false }));
    } catch { setPeople(current => ({ ...current, failed: true })); }
  }
  function codeFor(text: string): string | null {
    const wanted = text.trim().toLocaleLowerCase(locale);
    if (!wanted) return '';
    return actions.find(item => item.words.toLocaleLowerCase(locale) === wanted)?.code
      ?? (/^[A-Z][A-Z0-9_]{0,79}$/.test(text.trim().toUpperCase()) ? text.trim().toUpperCase() : null);
  }
  function search(filters: Filters) { setDraft(filters); setAction(filters.action ? auditText(filters.action, locale) : ''); void read(filters); }

  useEffect(() => { setAction(draft.action ? auditText(draft.action, locale) : ''); }, [locale]);
  useEffect(() => {
    void loadPeople();
    void read(initialFilters);
    return () => { call.current++; };
  }, []);

  function input(key: 'targetId'|'from'|'through', options: { type?: string; pattern?: string; min?: string; max?: string }) {
    return <label>{t[key]}<input {...options} value={draft[key]} onChange={event =>
      setDraft(current => ({ ...current, [key]: event.target.value }))} /></label>;
  }
  const shownPeople = people.items.filter(person => !draft.branchId || person.branch_id === draft.branchId || person.branch_id === null);
  const named = !draft.actorId || shownPeople.some(person => person.id === draft.actorId);
  return <section className="panel" data-audit-workspace aria-busy={busy}>
    <form className="actions" onSubmit={event => {
      event.preventDefault();
      const code = codeFor(action);
      if (code === null) { actionField.current?.setCustomValidity(t.unknownAction); actionField.current?.reportValidity(); return; }
      const filters = { ...draft, action: code };
      setDraft(filters); void read(filters);
    }}>
      {organizationAccess && <label>{t.branchId}<select value={draft.branchId} onChange={event =>
        setDraft(current => ({ ...current, branchId: event.target.value }))}>
        <option value="">{t.all}</option>{branches.map(branch => <option value={branch.id} key={branch.id}>{branch.name}</option>)}
      </select></label>}
      <label>{t.action}<input ref={actionField} list="audit-actions" placeholder={t.actionHint} value={action} onChange={event => { event.target.setCustomValidity(''); setAction(event.target.value); }} /></label>
      <datalist id="audit-actions">{actions.map(item => <option key={item.code} value={item.words} />)}</datalist>
      <label>{t.actorId}<select value={draft.actorId} onChange={event => setDraft(current => ({ ...current, actorId: event.target.value }))}>
        <option value="">{t.everyone}</option>{!named && <option value={draft.actorId}>{people.items.find(person => person.id === draft.actorId)?.name ?? page.items.find(item => item.actorId === draft.actorId)?.actorName ?? t.user}</option>}
        {shownPeople.map(person => <option key={person.id} value={person.id}>{person.name} · {person.email}</option>)}
      </select></label>
      {people.next && <button type="button" className="secondary" onClick={() => void loadPeople(people.next!)}>{t.morePeople}</button>}
      {input('targetId', { pattern: uuidInput })}
      {input('from', { type: 'date', max: draft.through || undefined })}
      {input('through', { type: 'date', min: draft.from || undefined })}
      <button disabled={busy}>{t.search}</button>
      {Object.values(applied).some(Boolean) && <button type="button" className="secondary" onClick={() => search(initialFilters)}>{t.clear}</button>}
    </form>
    {people.failed && <p role="status">{t.peopleError}</p>}
    {busy && <p role="status">{t.loading}</p>}
    {error && <p role="alert">{t.error}</p>}
    {!error && !busy && !page.items.length && <p>{t.empty}</p>}
    {page.items.length > 0 && <div className="table-scroll"><table>
      <thead><tr><th>{t.time}</th><th>{t.scope}</th><th>{t.actor}</th><th>{t.action}</th><th>{t.target}</th></tr></thead>
      <tbody>{page.items.map(item => <tr key={item.id} data-audit-event={item.id}>
        <td><time dateTime={item.createdAt}>{new Date(item.createdAt).toLocaleString(locale)}</time></td>
        <td>{item.branchName ?? t.organization}</td>
        <td>{item.actorName ?? (item.systemActor ? t.system : t.user)}
          {item.actorId && item.actorId !== applied.actorId && <small><button type="button" className="link" disabled={busy} onClick={() => search({ ...initialFilters, branchId: applied.branchId, actorId: item.actorId! })}>{t.samePerson}</button></small>}</td>
        <td data-action={item.action} title={`${t.code}: ${item.action}`}>{auditText(item.action, locale)}
          {item.lifecycleChange && <small>{stateText(item.lifecycleChange.from, locale)} {locale === 'ar' ? '←' : '→'} {stateText(item.lifecycleChange.to, locale)}</small>}</td>
        <td>{auditTargetText(item.targetType, locale)}{item.targetId && <small><bdi>{item.targetId}</bdi></small>}
          {item.targetId && item.targetId !== applied.targetId && <small><button type="button" className="link" disabled={busy} onClick={() => search({ ...initialFilters, branchId: applied.branchId, targetId: item.targetId! })}>{t.sameRecord}</button></small>}</td>
      </tr>)}</tbody>
    </table></div>}
    {page.nextBefore && <button type="button" disabled={busy} onClick={() => void read(applied, page.nextBefore!)}>{t.more}</button>}
  </section>;
}
