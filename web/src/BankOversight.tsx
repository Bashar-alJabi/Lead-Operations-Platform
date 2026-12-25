import { useEffect, useRef, useState } from 'react';
import { fetchFile } from './api.js';
import { stateText } from './state-text.js';
import { Icon } from './WorkspaceIcons';

type Locale = 'ar' | 'en' | 'fr';
type Api = <T>(path: string, options?: RequestInit) => Promise<T>;
type Mode = 'LIVE' | 'TEST';
type Period = 'TODAY' | 'WEEK' | 'MONTH' | 'CUSTOM';
type Concern = '' | 'ONE_PERSON' | 'WITHOUT_BANK_EVIDENCE';
type Exception = { id: string; source: 'TRUSTED_FEED' | 'AUTHORIZED_MANUAL'; reason: string; accountId: string; account: string; branch: string; transactionId: string; reference: string;
  amount: string; currency: string; settledAt: string; recordedAt: string; explanation: string | null; recordedBy: string | null; version: number; retryable: boolean;
  leadId: string | null; contactName: string | null; expectedAmount: string | null; expectedCurrency: string | null; requestedAt: string | null;
  reviewNote: string | null; reviewedAt: string | null; reviewedBy: string | null };
type Exceptions = { open: number; items: Exception[]; nextCursor: string | null };
type Confirmation = { id: string; source: 'TRUSTED_FEED' | 'AUTHORIZED_MANUAL'; leadId: string; contactName: string | null; branch: string; account: string; reference: string; transactionId: string;
  amount: string; currency: string; settledAt: string; requestedAt: string; requestedBy: string; confirmedAt: string; confirmedBy: string | null; reason: string | null;
  samePerson: boolean; accountBySamePerson: boolean; accountChangedAt: string | null; bankEvidence: 'SAME' | 'DIFFERENT' | 'NOT_RECEIVED' | 'NO_SOURCE' };
type Account = { accountId: string; name: string; accountIdentifier: string; branch: string; mode: string; currency: string; manualCount: number; manualAmount: string;
  feedCount: number; feedAmount: string; waitingCount: number; waitingAmount: string; statementAmount: string };
type Change = { accountId: string; account: string; branch: string; at: string; by: string | null; reason: string; change: string };
type Report = { total: number; onePerson: number; withoutBankEvidence: number; items: Confirmation[]; accounts: Account[]; accountChanges: Change[];
  page: number; pageSize: number; timezone: string; period: { from: string; to: string } };

const reasons: Record<string, Record<Locale, readonly [string, string]>> = {
  BANK_REQUEST_NOT_FOUND: {
    ar: ['لا يوجد طلب بهذا المرجع.', 'ابحث في كشف البنك عن الدافع. إذا كان التحويل لعميل محتمل، فأكّده من ملفه بعد مطابقة المبلغ والتاريخ.'],
    en: ['No request carries this reference.', 'Look up the payer in the bank statement. If the transfer belongs to a lead, confirm it from that lead after matching amount and date.'],
    fr: ['Aucune demande ne porte cette référence.', 'Recherchez le payeur dans le relevé. Si le virement concerne un prospect, confirmez-le depuis sa fiche après contrôle du montant et de la date.'] },
  BANK_CONFIRMATION_MISMATCH: {
    ar: ['المبلغ أو العملة في البنك يختلفان عن الطلب.', 'لا تؤكد الدفع. اتفق مع العميل على الفرق، أو أنشئ طلبًا جديدًا بالمبلغ الصحيح.'],
    en: ['The amount or currency at the bank differs from the request.', 'Do not confirm it. Settle the difference with the customer, or create a new request for the right amount.'],
    fr: ['Le montant ou la devise à la banque diffère de la demande.', 'Ne confirmez pas. Réglez l’écart avec le client ou créez une nouvelle demande du bon montant.'] },
  BANK_SETTLEMENT_PREDATES_REQUEST: {
    ar: ['وصل التحويل إلى البنك قبل إنشاء الطلب.', 'تحقق هل يخص طلبًا أقدم أو عميلًا آخر. لا تغيّر التاريخ ليناسب الطلب.'],
    en: ['The bank settled this transfer before the request existed.', 'Check whether it belongs to an earlier request or another customer. Do not change the date to fit.'],
    fr: ['La banque a réglé ce virement avant la création de la demande.', 'Vérifiez s’il concerne une demande antérieure ou un autre client. Ne modifiez pas la date.'] },
  BANK_NON_SETTLEMENT_CONFLICT: {
    ar: ['أُغلق الطلب على أنه غير مدفوع، ثم أظهر البنك تحويلًا له.', 'راجع الدليلين مع المسؤول المالي. يبقى الطلب مغلقًا إلى أن يُحسم الأمر.'],
    en: ['The request was closed as unpaid, and the bank then showed a transfer for it.', 'Review both pieces of evidence with finance. The request stays closed until this is settled.'],
    fr: ['La demande a été clôturée comme impayée, puis la banque a montré un virement.', 'Examinez les deux preuves avec la finance. La demande reste clôturée en attendant.'] },
  BANK_TRANSACTION_ALREADY_USED: {
    ar: ['أكدت هذه الحركة البنكية طلبًا آخر من قبل.', 'تحقق أي الطلبين يخصها. الحركة الواحدة لا تؤكد طلبين.'],
    en: ['This bank transaction already confirmed another request.', 'Check which request it belongs to. One transaction cannot confirm two.'],
    fr: ['Cette opération bancaire a déjà confirmé une autre demande.', 'Vérifiez à quelle demande elle appartient. Une opération n’en confirme pas deux.'] },
  BANK_REQUEST_ALREADY_CONFIRMED: {
    ar: ['تأكد هذا الطلب سابقًا بحركة بنكية أخرى.', 'ربما دفع العميل مرتين. راجع كشف البنك.'],
    en: ['This request was already confirmed with another transaction.', 'The customer may have paid twice. Check the bank statement.'],
    fr: ['Cette demande a déjà été confirmée par une autre opération.', 'Le client a peut-être payé deux fois. Vérifiez le relevé.'] },
  TECHNICAL: {
    ar: ['لم تكتمل المطابقة لسبب تقني.', 'أعد المحاولة. إن تكرر السبب، فأبلغ المسؤول العام.'],
    en: ['Matching did not finish for a technical reason.', 'Try again. If it repeats, tell a Super Admin.'],
    fr: ['Le rapprochement n’a pas abouti pour une raison technique.', 'Réessayez. Si cela se répète, prévenez un super administrateur.'] },
};
const words = {
  ar: { intro: 'تحويلات البنك التي تحتاج قرارًا، وما تأكد منها، ومن غيّر بيانات حسابات الاستقبال.', mode: 'السجلات', branch: 'الفرع', allBranches: 'كل الفروع', refresh: 'تحديث',
    review: 'تحويلات تحتاج مراجعة', reviewHelp: 'لم يؤكد أي منها دفعًا. تسجيل المراجعة لا يغيّر الدفع ولا الاشتراك.', none: 'لا تحويلات تنتظر المراجعة.', noneReviewed: 'لا مراجعات مسجلة.',
    open: 'بانتظار المراجعة', reviewed: 'تمت مراجعتها', bankAmount: 'المبلغ في البنك', expected: 'المبلغ المطلوب', settled: 'تاريخ البنك', requested: 'تاريخ الطلب', transaction: 'رقم الحركة', reference: 'مرجع الطلب',
    account: 'حساب الاستقبال', lead: 'فتح العميل المحتمل', anonymous: 'عميل محتمل دون اسم', recordedBy: 'سجّله', feed: 'إشعار من البنك', next: 'الخطوة التالية', note: 'ماذا وجدت؟', done: 'تسجيل المراجعة', retry: 'إعادة المحاولة', more: 'المزيد',
    report: 'التحويلات المؤكدة', reportHelp: 'مرتبة حسب تاريخ البنك لتقارنها بكشف الحساب.', managerScope: 'لا يشمل هذا التقرير سجلات عملاء انتقلوا إلى فرع آخر. التقرير الكامل لدى المسؤول العام.',
    TODAY: 'اليوم', WEEK: 'هذا الأسبوع', MONTH: 'هذا الشهر', CUSTOM: 'فترة محددة', period: 'الفترة', from: 'من', to: 'إلى', apply: 'عرض', download: 'تنزيل CSV',
    compare: 'المقارنة بكشف الحساب', currency: 'العملة', manual: 'أكدها مدير', automatic: 'أكدها إشعار البنك', waiting: 'لم تُحسم', sum: 'المجموع المتوقع في الكشف', noTotals: 'لا تحويلات في هذه الفترة.',
    ALL: 'الكل', ONE_PERSON: 'شخص واحد في أكثر من خطوة', WITHOUT_BANK_EVIDENCE: 'بلا إشعار مطابق من البنك', sort: 'الترتيب', SETTLED: 'الأحدث', AMOUNT: 'الأعلى مبلغًا', amount: 'المبلغ', customer: 'العميل', people: 'من طلب ومن أكد', evidence: 'دليل البنك',
    asked: 'طلبه', confirmed: 'أكده', samePerson: 'الشخص نفسه طلب وأكد', sameAccount: 'المؤكِّد أضاف حساب الاستقبال أو عدّله', accountChanged: 'آخر تعديل للحساب',
    SAME: 'إشعار البنك مطابق', DIFFERENT: 'إشعار البنك مختلف', NOT_RECEIVED: 'لم يصل إشعار من البنك', NO_SOURCE: 'لا مصدر آلي لهذا الحساب', empty: 'لا تحويلات مؤكدة في هذا العرض.', previous: 'السابق', following: 'التالي',
    changes: 'تغييرات حسابات الاستقبال', changesHelp: 'رقم الحساب واسم المستفيد لا يتغيران بعد الحفظ. أي حساب مختلف يظهر هنا حسابًا جديدًا.', noChanges: 'لا تغييرات في هذه الفترة.', by: 'بواسطة',
    ACCOUNT_ADDED: 'أضيف حساب جديد', ACCOUNT_ENABLED: 'فُعّل الحساب', ACCOUNT_DISABLED: 'أوقف الحساب', ACCOUNT_INSTRUCTIONS_CHANGED: 'تغيّرت تعليمات التحويل', ACCOUNT_RENAMED: 'تغيّر اسم الحساب', BANK_SOURCE_APPROVED: 'اعتُمد مصدر إشعارات للبنك' },
  en: { intro: 'Bank transfers that need a decision, what was confirmed, and who changed the receiving accounts.', mode: 'Records', branch: 'Branch', allBranches: 'All branches', refresh: 'Refresh',
    review: 'Transfers that need review', reviewHelp: 'None of these confirmed a payment. Recording a review changes neither the payment nor the enrollment.', none: 'No transfers are waiting for review.', noneReviewed: 'No reviews recorded.',
    open: 'Waiting for review', reviewed: 'Reviewed', bankAmount: 'Amount at the bank', expected: 'Amount requested', settled: 'Bank date', requested: 'Request date', transaction: 'Transaction', reference: 'Request reference',
    account: 'Receiving account', lead: 'Open lead', anonymous: 'Lead without a name', recordedBy: 'Recorded by', feed: 'Bank notice', next: 'Next step', note: 'What did you find?', done: 'Record the review', retry: 'Try again', more: 'More',
    report: 'Confirmed transfers', reportHelp: 'Listed by bank date, to compare with the account statement.', managerScope: 'This report leaves out leads that moved to another branch. The Super Admin has the complete report.',
    TODAY: 'Today', WEEK: 'This week', MONTH: 'This month', CUSTOM: 'Chosen dates', period: 'Period', from: 'From', to: 'To', apply: 'Show', download: 'Download CSV',
    compare: 'Compare with the statement', currency: 'Currency', manual: 'Confirmed by a manager', automatic: 'Confirmed by bank notice', waiting: 'Not settled yet', sum: 'Expected on the statement', noTotals: 'No transfers in this period.',
    ALL: 'All', ONE_PERSON: 'One person in several steps', WITHOUT_BANK_EVIDENCE: 'Without a matching bank notice', sort: 'Order', SETTLED: 'Newest', AMOUNT: 'Highest amount', amount: 'Amount', customer: 'Customer', people: 'Requested and confirmed by', evidence: 'Bank evidence',
    asked: 'Requested by', confirmed: 'Confirmed by', samePerson: 'Same person requested and confirmed', sameAccount: 'The confirmer added or changed the receiving account', accountChanged: 'Account last changed',
    SAME: 'Bank notice matches', DIFFERENT: 'Bank notice differs', NOT_RECEIVED: 'No bank notice arrived', NO_SOURCE: 'No automatic source for this account', empty: 'No confirmed transfers in this view.', previous: 'Previous', following: 'Next',
    changes: 'Receiving account changes', changesHelp: 'The account number and beneficiary cannot change once saved. A different account appears here as a new one.', noChanges: 'No changes in this period.', by: 'by',
    ACCOUNT_ADDED: 'New account added', ACCOUNT_ENABLED: 'Account turned on', ACCOUNT_DISABLED: 'Account turned off', ACCOUNT_INSTRUCTIONS_CHANGED: 'Transfer instructions changed', ACCOUNT_RENAMED: 'Account renamed', BANK_SOURCE_APPROVED: 'Bank notice source approved' },
  fr: { intro: 'Virements qui demandent une décision, ceux confirmés, et qui a modifié les comptes de réception.', mode: 'Données', branch: 'Agence', allBranches: 'Toutes les agences', refresh: 'Actualiser',
    review: 'Virements à examiner', reviewHelp: 'Aucun n’a confirmé de paiement. Enregistrer un examen ne change ni le paiement ni l’inscription.', none: 'Aucun virement en attente d’examen.', noneReviewed: 'Aucun examen enregistré.',
    open: 'À examiner', reviewed: 'Examinés', bankAmount: 'Montant à la banque', expected: 'Montant demandé', settled: 'Date bancaire', requested: 'Date de la demande', transaction: 'Opération', reference: 'Référence de la demande',
    account: 'Compte de réception', lead: 'Ouvrir le prospect', anonymous: 'Prospect sans nom', recordedBy: 'Enregistré par', feed: 'Avis de la banque', next: 'Étape suivante', note: 'Qu’avez-vous constaté ?', done: 'Enregistrer l’examen', retry: 'Réessayer', more: 'Plus',
    report: 'Virements confirmés', reportHelp: 'Classés par date bancaire, à comparer au relevé de compte.', managerScope: 'Ce rapport exclut les prospects transférés à une autre agence. Le super administrateur dispose du rapport complet.',
    TODAY: 'Aujourd’hui', WEEK: 'Cette semaine', MONTH: 'Ce mois-ci', CUSTOM: 'Dates choisies', period: 'Période', from: 'Du', to: 'Au', apply: 'Afficher', download: 'Télécharger le CSV',
    compare: 'Comparer au relevé', currency: 'Devise', manual: 'Confirmés par un responsable', automatic: 'Confirmés par avis bancaire', waiting: 'Non réglés', sum: 'Attendu sur le relevé', noTotals: 'Aucun virement sur cette période.',
    ALL: 'Tous', ONE_PERSON: 'Une seule personne pour plusieurs étapes', WITHOUT_BANK_EVIDENCE: 'Sans avis bancaire concordant', sort: 'Ordre', SETTLED: 'Plus récents', AMOUNT: 'Montant décroissant', amount: 'Montant', customer: 'Client', people: 'Demandé et confirmé par', evidence: 'Preuve bancaire',
    asked: 'Demandé par', confirmed: 'Confirmé par', samePerson: 'Même personne pour la demande et la confirmation', sameAccount: 'La personne qui confirme a ajouté ou modifié le compte', accountChanged: 'Dernière modification du compte',
    SAME: 'Avis bancaire concordant', DIFFERENT: 'Avis bancaire différent', NOT_RECEIVED: 'Aucun avis bancaire reçu', NO_SOURCE: 'Aucune source automatique pour ce compte', empty: 'Aucun virement confirmé dans cette vue.', previous: 'Précédent', following: 'Suivant',
    changes: 'Modifications des comptes de réception', changesHelp: 'Le numéro de compte et le bénéficiaire ne changent pas après l’enregistrement. Un autre compte apparaît ici comme nouveau.', noChanges: 'Aucune modification sur cette période.', by: 'par',
    ACCOUNT_ADDED: 'Nouveau compte ajouté', ACCOUNT_ENABLED: 'Compte activé', ACCOUNT_DISABLED: 'Compte désactivé', ACCOUNT_INSTRUCTIONS_CHANGED: 'Instructions de virement modifiées', ACCOUNT_RENAMED: 'Compte renommé', BANK_SOURCE_APPROVED: 'Source d’avis bancaires approuvée' },
} as const;
const periods: Period[] = ['TODAY', 'WEEK', 'MONTH', 'CUSTOM'];

export function BankOversight({ locale, api, role, branches, initialMode = 'LIVE', onOpenLead }: { locale: Locale; api: Api; role: 'SUPER_ADMIN' | 'MANAGER';
  branches: { id: string; name: string }[]; initialMode?: Mode; onOpenLead: (id: string) => void }) {
  const t = words[locale];
  const [mode, setMode] = useState<Mode>(initialMode), [branchId, setBranchId] = useState('');
  const [reviewed, setReviewed] = useState(false), [exceptions, setExceptions] = useState<Exceptions | null>(null);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [period, setPeriod] = useState<Period>('MONTH'), [range, setRange] = useState({ from: '', to: '' });
  const [concern, setConcern] = useState<Concern>(''), [sort, setSort] = useState<'SETTLED' | 'AMOUNT'>('SETTLED');
  const [report, setReport] = useState<Report | null>(null);
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  const latest = useRef({ exceptions: 0, report: 0 });
  const scope = () => new URLSearchParams({ paymentMode: mode, ...(branchId ? { branchId } : {}) });
  const time = (value: string) => new Date(value).toLocaleString(locale);

  async function loadExceptions(cursor?: string) {
    const turn = ++latest.current.exceptions, query = scope();
    query.set('state', reviewed ? 'REVIEWED' : 'OPEN'); if (cursor) query.set('cursor', cursor);
    const page = await api<Exceptions>('/api/payments/bank-exceptions?' + query);
    if (turn === latest.current.exceptions) setExceptions((old) => cursor && old ? { ...page, items: [...old.items, ...page.items] } : page);
  }
  function reportQuery() {
    const query = scope(); query.set('period', period);
    if (period === 'CUSTOM') { query.set('from', range.from); query.set('to', range.to); }
    if (concern) query.set('concern', concern);
    return query;
  }
  async function loadReport(page = 1) {
    const turn = ++latest.current.report, query = reportQuery();
    query.set('sort', sort); query.set('page', String(page));
    const next = await api<Report>('/api/payments/bank-oversight?' + query);
    if (turn === latest.current.report) setReport(next);
  }
  async function run(work: () => Promise<unknown>) { setBusy(true); setError(''); try { await work(); } catch (failure) { setError(String(failure)); } finally { setBusy(false); } }
  useEffect(() => { setExceptions(null); void run(() => loadExceptions()); }, [api, mode, branchId, reviewed]);
  const datesReady = period !== 'CUSTOM' || !!range.from && !!range.to;
  // Chosen dates load only when the person asks: half a range is not a period.
  useEffect(() => { if (period !== 'CUSTOM') void run(() => loadReport()); }, [api, mode, branchId, period, concern, sort]);
  useEffect(() => () => { latest.current = { exceptions: -1, report: -1 }; }, []);

  async function download() {
    const response = await fetchFile('/api/payments/bank-oversight/export?' + reportQuery());
    const url = URL.createObjectURL(await response.blob()), link = document.createElement('a');
    link.href = url; link.download = `bank-transfers-${report!.period.from}-${report!.period.to}.csv`; link.click(); URL.revokeObjectURL(url);
  }
  const lead = (id: string, name: string | null) => <button type="button" className="link" onClick={() => onOpenLead(id)}><bdi>{name ?? t.anonymous}</bdi></button>;
  const pages = report ? Math.max(1, Math.ceil(report.total / report.pageSize)) : 1;

  return <section className="bank-oversight" data-bank-oversight>
    <header className="panel"><p>{t.intro}</p><div className="campaign-form">
      <label>{t.mode}<select aria-label={t.mode} value={mode} onChange={(event) => setMode(event.target.value as Mode)}>{(['LIVE', 'TEST'] as const).map((value) => <option key={value} value={value}>{stateText(value, locale)}</option>)}</select></label>
      {role === 'SUPER_ADMIN' && <label>{t.branch}<select aria-label={t.branch} value={branchId} onChange={(event) => setBranchId(event.target.value)}><option value="">{t.allBranches}</option>
        {branches.map((branch) => <option key={branch.id} value={branch.id}>{branch.name}</option>)}</select></label>}
      <button type="button" className="secondary" disabled={busy} onClick={() => void run(() => Promise.all([loadExceptions(), datesReady ? loadReport() : undefined]))}>{t.refresh}</button></div>
      {error && <p role="alert" className="error">{error}</p>}</header>

    <section className="panel" data-bank-exceptions><h2><Icon name="shield" /> {t.review}{exceptions && exceptions.open > 0 && <> <span className="badge" data-tone="attention">{exceptions.open}</span></>}</h2><p>{t.reviewHelp}</p>
      <div className="actions" role="group" aria-label={t.review}>{[false, true].map((value) => <button type="button" className="secondary" key={String(value)} aria-pressed={reviewed === value} onClick={() => setReviewed(value)}>{value ? t.reviewed : t.open}</button>)}</div>
      {exceptions && !exceptions.items.length && <p>{reviewed ? t.noneReviewed : t.none}</p>}
      <ul className="bank-exceptions">{exceptions?.items.map((item) => { const [what, next] = (reasons[item.reason] ?? reasons.TECHNICAL!)[locale]; const note = notes[item.id] ?? '';
        return <li key={item.id} data-bank-exception={item.reason}><h3>{what}</h3>
          <dl>
            <div><dt>{t.bankAmount}</dt><dd><bdi>{item.amount} {item.currency}</bdi></dd></div>
            {item.expectedAmount && <div><dt>{t.expected}</dt><dd><bdi>{item.expectedAmount} {item.expectedCurrency}</bdi></dd></div>}
            <div><dt>{t.settled}</dt><dd><time dateTime={item.settledAt}>{time(item.settledAt)}</time></dd></div>
            {item.requestedAt && <div><dt>{t.requested}</dt><dd><time dateTime={item.requestedAt}>{time(item.requestedAt)}</time></dd></div>}
            <div><dt>{t.transaction}</dt><dd><bdi>{item.transactionId}</bdi></dd></div>
            <div><dt>{t.reference}</dt><dd><bdi>{item.reference}</bdi></dd></div>
            <div><dt>{t.account}</dt><dd><bdi>{item.account}</bdi> · <bdi>{item.branch}</bdi></dd></div>
            <div><dt>{t.recordedBy}</dt><dd><bdi>{item.recordedBy ?? t.feed}</bdi>{item.explanation && <> · {item.explanation}</>}</dd></div>
            {item.leadId && <div><dt>{t.customer}</dt><dd>{lead(item.leadId, item.contactName)}</dd></div>}
          </dl>
          {item.reviewedAt ? <p>{t.reviewed}: {item.reviewNote} · {item.reviewedBy} · <time dateTime={item.reviewedAt}>{time(item.reviewedAt)}</time></p> : <>
            <p><strong>{t.next}:</strong> {next}</p>
            <form onSubmit={(event) => { event.preventDefault(); void run(async () => {
              await api(`/api/payments/bank-exceptions/${item.id}/review`, { method: 'POST', body: JSON.stringify({ version: item.version, note }) });
              setNotes((old) => ({ ...old, [item.id]: '' })); await loadExceptions(); }); }}>
              <label>{t.note}<input value={note} required minLength={3} maxLength={500} onChange={(event) => setNotes((old) => ({ ...old, [item.id]: event.target.value }))} /></label>
              <button disabled={busy || note.trim().length < 3}>{t.done}</button>
              {item.retryable && <button type="button" className="secondary" disabled={busy || note.trim().length < 3} onClick={() => void run(async () => {
                await api(`/api/payments/bank-accounts/${item.accountId}/events/${item.id}/retry`, { method: 'POST', body: JSON.stringify({ version: item.version, reason: note.trim() }) }); await loadExceptions(); })}>{t.retry}</button>}
            </form></>}
        </li>; })}</ul>
      {exceptions?.nextCursor && <button type="button" className="secondary" disabled={busy} onClick={() => void run(() => loadExceptions(exceptions.nextCursor!))}>{t.more}</button>}
    </section>

    <section className="panel" data-bank-report><h2><Icon name="money" /> {t.report}</h2><p>{t.reportHelp}{role === 'MANAGER' && <> {t.managerScope}</>}</p>
      <form className="campaign-form" onSubmit={(event) => { event.preventDefault(); void run(() => loadReport()); }}>
        <label>{t.period}<select aria-label={t.period} value={period} onChange={(event) => { const next = event.target.value as Period; if (next === 'CUSTOM' && report) setRange(report.period); setPeriod(next); }}>{periods.map((value) => <option key={value} value={value}>{t[value]}</option>)}</select></label>
        {period === 'CUSTOM' && <><label>{t.from}<input type="date" required max={range.to || undefined} value={range.from} onChange={(event) => setRange((old) => ({ ...old, from: event.target.value }))} /></label>
          <label>{t.to}<input type="date" required min={range.from || undefined} value={range.to} onChange={(event) => setRange((old) => ({ ...old, to: event.target.value }))} /></label><button disabled={busy}>{t.apply}</button></>}
        <label>{t.sort}<select aria-label={t.sort} value={sort} onChange={(event) => setSort(event.target.value as typeof sort)}>{(['SETTLED', 'AMOUNT'] as const).map((value) => <option key={value} value={value}>{t[value]}</option>)}</select></label>
        <button type="button" className="secondary" disabled={busy || !report || !datesReady} onClick={() => void run(download)}>{t.download}</button></form>
      {report && <>
        <p><strong><bdi>{report.period.from}</bdi> – <bdi>{report.period.to}</bdi></strong> · <bdi>{report.timezone}</bdi></p>
        <h3>{t.compare}</h3>{report.accounts.length ? <div className="table-scroll"><table data-bank-accounts><thead><tr><th scope="col">{t.account}</th><th scope="col">{t.currency}</th><th scope="col">{t.manual}</th><th scope="col">{t.automatic}</th><th scope="col">{t.waiting}</th><th scope="col">{t.sum}</th></tr></thead>
          <tbody>{report.accounts.map((row) => <tr key={row.accountId + row.currency + row.mode}><td><bdi>{row.name}</bdi> · <bdi>{row.branch}</bdi><br /><bdi>{row.accountIdentifier}</bdi></td><td>{row.currency}</td>
            <td><bdi>{row.manualAmount}</bdi> ({row.manualCount})</td><td><bdi>{row.feedAmount}</bdi> ({row.feedCount})</td><td><bdi>{row.waitingAmount}</bdi> ({row.waitingCount})</td><td><strong><bdi>{row.statementAmount}</bdi></strong></td></tr>)}</tbody></table></div> : <p>{t.noTotals}</p>}
        <div className="actions" role="group" aria-label={t.evidence}>{([['', t.ALL, null], ['ONE_PERSON', t.ONE_PERSON, report.onePerson], ['WITHOUT_BANK_EVIDENCE', t.WITHOUT_BANK_EVIDENCE, report.withoutBankEvidence]] as const).map(([value, label, count]) =>
          <button type="button" className="secondary" key={value} aria-pressed={concern === value} disabled={busy} onClick={() => setConcern(value)}>{label}{count !== null && <> ({count})</>}</button>)}</div>
        {report.items.length ? <div className="table-scroll"><table data-bank-confirmations><thead><tr><th scope="col">{t.settled}</th><th scope="col">{t.amount}</th><th scope="col">{t.customer}</th><th scope="col">{t.people}</th><th scope="col">{t.evidence}</th><th scope="col">{t.account}</th></tr></thead>
          <tbody>{report.items.map((item) => <tr key={item.id} data-bank-confirmation={item.id}><td><time dateTime={item.settledAt}>{time(item.settledAt)}</time><br /><bdi>{item.transactionId}</bdi></td>
            <td><strong><bdi>{item.amount} {item.currency}</bdi></strong></td><td>{lead(item.leadId, item.contactName)}<br /><bdi>{item.reference}</bdi></td>
            <td>{t.asked}: <bdi>{item.requestedBy}</bdi><br />{t.confirmed}: <bdi>{item.confirmedBy ?? t.feed}</bdi>{item.reason && <><br /><q>{item.reason}</q></>}
              {item.samePerson && <><br /><span className="badge" data-tone="attention">{t.samePerson}</span></>}{item.accountBySamePerson && <><br /><span className="badge" data-tone="attention">{t.sameAccount}</span></>}</td>
            <td><span className="badge" data-tone={item.bankEvidence === 'SAME' ? 'positive' : item.bankEvidence === 'DIFFERENT' ? 'danger' : 'neutral'}>{t[item.bankEvidence]}</span></td>
            <td><bdi>{item.account}</bdi> · <bdi>{item.branch}</bdi>{item.accountChangedAt && <><br /><small>{t.accountChanged}: <time dateTime={item.accountChangedAt}>{time(item.accountChangedAt)}</time></small></>}</td></tr>)}</tbody></table></div> : <p>{t.empty}</p>}
        {pages > 1 && <div className="actions"><button type="button" className="secondary" disabled={busy || report.page <= 1} onClick={() => void run(() => loadReport(report.page - 1))}>{t.previous}</button>
          <span><bdi>{report.page} / {pages}</bdi></span><button type="button" className="secondary" disabled={busy || report.page >= pages} onClick={() => void run(() => loadReport(report.page + 1))}>{t.following}</button></div>}
        <h3>{t.changes}</h3><p>{t.changesHelp}</p>{report.accountChanges.length ? <ul className="bank-account-changes">{report.accountChanges.map((item, index) => <li key={item.accountId + item.at + index}>
          <strong>{t[item.change as 'ACCOUNT_ADDED']}</strong> · <bdi>{item.account}</bdi> · <bdi>{item.branch}</bdi> · {t.by} <bdi>{item.by ?? '—'}</bdi> · <time dateTime={item.at}>{time(item.at)}</time><br /><q>{item.reason}</q></li>)}</ul> : <p>{t.noChanges}</p>}
      </>}
    </section>
  </section>;
}
