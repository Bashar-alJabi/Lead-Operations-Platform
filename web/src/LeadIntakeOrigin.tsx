import { reasonKnown, reasonText } from './reason-text.js';
import { stateText } from './state-text.js';
import { codeText } from './error-text.js';
import { useEffect, useRef, useState } from 'react';
type Origin = { id: string; originKind: 'HUMAN_MANUAL'|'SOURCE'|'APPROVED_IMPORT'|'RETURNING_INBOUND'; sourceKind: string; createdAt: string; routing: { method: string; reason: string; ownerId: string | null; ownerName?: string | null };
  initialAI: { id: string; state: 'ADMITTED'|'BLOCKED'; blockers: string[]; createdAt: string; knowledgeVersion: number | null;
    ownerAvailable: boolean | null; initialContactWithoutAgent: boolean | null; senderReason: string | null;
    runtime?:{jobState:string;jobVersion:number;canRequestRecovery:boolean;failureCount:number;errorCode:string|null;actionState:string|null;conversationId:string|null;messageId:string|null;deliveryState:string|null}|null } | null };
type Api = <T>(path: string, options?: RequestInit) => Promise<T>;
const labels = {
  ar: { title: 'كيف وصل العميل', read: 'مراجعة مصدر الإنشاء', empty: 'لا يوجد سجل يوضح كيف أُضيف هذا العميل.', manual: 'إدخال يدوي بواسطة مستخدم مخوّل', source: 'استقبال من مصدر مرتبط', at: 'وقت توثيق الإنشاء', routing: 'التوزيع عند الإنشاء', owner: 'المالك عند الإنشاء', unassigned: 'دون مالك', byHand: 'إسناد يدوي', otherOwner: 'موظف من خارج الفرع', note: 'هذا سجل تاريخي. قد يكون المالك الحالي مختلفًا.' },
  en: { title: 'Lead intake origin', read: 'Review intake origin', empty: 'No verified intake record is available for this Lead.', manual: 'Manual entry by an authorized user', source: 'Intake from a connected source', at: 'Recorded at', routing: 'Routing at intake', owner: 'Owner at intake', unassigned: 'Unassigned', byHand: 'Manual assignment', otherOwner: 'Someone outside the branch', note: 'This is a historical record. The current owner may differ.' },
  fr: { title: 'Origine de création du prospect', read: 'Consulter l’origine', empty: 'Aucune trace de création vérifiée disponible pour ce prospect.', manual: 'Saisie manuelle par un utilisateur autorisé', source: 'Réception depuis une source connectée', at: 'Enregistré le', routing: 'Distribution à la création', owner: 'Responsable à la création', unassigned: 'Non attribué', byHand: 'Attribution manuelle', otherOwner: 'Une personne hors de l’agence', note: 'Il s’agit d’un historique. Le responsable actuel peut être différent.' },
};
const performanceReasons: Record<string, { ar: string; en: string; fr: string }> = {
  HUMAN_PERFORMANCE: { ar: 'إسناد حسب الأداء البشري', en: 'Assigned by human performance', fr: 'Attribution selon la performance humaine' },
  INSUFFICIENT_HUMAN_SAMPLE_FALLBACK: { ar: 'استُخدم البديل المعتمد لعدم كفاية العينة البشرية',
    en: 'Used the configured fallback because human samples were insufficient',
    fr: 'Repli configuré appliqué faute d’échantillons humains suffisants' },
  PERFORMANCE_POLICY_REQUIRED: { ar: 'تحتاج الحملة إلى سياسة توزيع معتمدة',
    en: 'Campaign needs an approved routing policy', fr: 'La campagne doit disposer d’une politique de routage approuvée' },
};
export function LeadIntakeOrigin({ leadId, revision, locale, api }: { leadId: string; revision: number; locale: 'ar'|'en'|'fr'; api: Api }) {
  const t = labels[locale], [value, setValue] = useState<{ origin: Origin | null } | null>(null), [busy, setBusy] = useState(false), [error, setError] = useState(''), sequence = useRef(0);
  const [reason,setReason]=useState('');
  const path='/api/leads/'+leadId+'/intake-origin';
  useEffect(() => { sequence.current++; setValue(null); setError(''); setBusy(false); setReason(''); return () => { sequence.current++; }; }, [leadId, revision]);
  async function read() {
    const s = ++sequence.current; setBusy(true); setError(''); setValue(null);
    try { const r = await api<{ origin: Origin | null }>(path); if (sequence.current === s) setValue(r); }
    catch (e) { if (sequence.current === s) { setValue(null); setError((e as Error).message); } }
    finally { if (sequence.current === s) setBusy(false); }
  }
  async function retry(admissionId:string,version:number){
    const s=++sequence.current;setBusy(true);setError('');
    try{
      await api(path+'/initial-ai/'+admissionId+'/retry',{method:'POST',body:JSON.stringify({version,reason:reason.trim()})});
      if(sequence.current===s){setReason('');await read();}
    }catch(failure){
      if(sequence.current===s){setValue(null);setError((failure as Error).message);}
    }finally{
      if(sequence.current===s)setBusy(false);
    }
  }
  const o = value?.origin, a = o?.initialAI;
  const aiLabels = {
    ar: { title: 'تقييم التواصل الأولي عند الإنشاء', admitted: 'استوفت إعدادات القبول الأولي', blocked: 'تعذّر القبول الأولي', pending: 'لم يبدأ التشغيل أو إرسال الرسالة. القبول لا يثبت التواصل أو التسليم.', knowledge: 'نسخة المعرفة المنشورة', sender: 'اختيار المرسل', availability: 'كان المالك متاحًا', yes: 'نعم', no: 'لا', fallback: 'عند غياب موظف متاح: متابعة الفرع بواسطة الإدارة', without: 'السماح بالتواصل دون موظف متاح' },
    en: { title: 'Initial contact assessment at intake', admitted: 'Initial configuration admitted', blocked: 'Initial admission blocked', pending: 'Runtime and message sending have not started. Admission does not prove contact or delivery.', knowledge: 'Published knowledge version', sender: 'Sender resolution', availability: 'Owner was available', yes: 'Yes', no: 'No', fallback: 'When no employee is available: branch manager attention', without: 'Contact without an available employee allowed' },
    fr: { title: 'Évaluation du premier contact à la création', admitted: 'Configuration initiale admise', blocked: 'Admission initiale bloquée', pending: 'Le traitement et l’envoi n’ont pas commencé. L’admission ne prouve aucun contact ni livraison.', knowledge: 'Version des connaissances publiées', sender: 'Sélection de l’expéditeur', availability: 'Responsable disponible à la création', yes: 'Oui', no: 'Non', fallback: 'Sans employé disponible : suivi par la direction de la succursale', without: 'Contact sans employé disponible autorisé' },
  }[locale];
  const unassessed = { ar: 'غير مُقيّم', en: 'Not assessed', fr: 'Non évalué' }[locale];
  const recovery={
    ar:{reason:'سبب إعادة المعالجة الأولية',submit:'إعادة المعالجة الأولية'},
    en:{reason:'Reason for retrying initial processing',submit:'Retry initial processing'},
    fr:{reason:'Motif de reprise du traitement initial',submit:'Relancer le traitement initial'},
  }[locale];
  return <section className="panel" data-lead-intake-origin><h3>{t.title}</h3><button disabled={busy} onClick={() => void read()}>{t.read}</button>
    {error && <p role="alert">{error}</p>}{value && !o && <p>{t.empty}</p>}{o && <div data-lead-intake-record><p>{o.originKind==='RETURNING_INBOUND'
      ? {ar:'أُنشئت من رسالة عميل عائد',en:'Created from a returning customer message',fr:'Créé à partir du message d’un client de retour'}[locale]
      : o.originKind === 'HUMAN_MANUAL' ? t.manual : o.originKind==='APPROVED_IMPORT'?{ar:'استيراد من مصدر معتمد',en:'Intake from an approved import',fr:'Import depuis une source approuvée'}[locale]:t.source} · {stateText(o.sourceKind,locale)}</p>
      <p>{t.at}: <time dateTime={o.createdAt}>{new Date(o.createdAt).toLocaleString(locale)}</time></p>
      <p>{t.routing}: {o.routing.method==='MANUAL' ? t.byHand : stateText(o.routing.method,locale)}{o.routing.reason!=='MANUAL_ROUTING' && <> · {performanceReasons[o.routing.reason]?.[locale] ?? stateText(o.routing.reason,locale)}</>}</p>
      <p style={{ overflowWrap: 'anywhere' }}>{t.owner}: {o.routing.ownerId ? o.routing.ownerName ?? t.otherOwner : t.unassigned}</p><p>{t.note}</p>
      {a && <div data-initial-ai-admission><h4>{aiLabels.title}</h4><p>{a.state === 'ADMITTED' ? aiLabels.admitted : aiLabels.blocked}</p>
        {!a.runtime&&<p>{aiLabels.pending}</p>}{a.runtime&&<div data-initial-ai-runtime><p>{stateText(a.runtime.jobState,locale)} · {stateText(a.runtime.actionState,locale)} · {stateText(a.runtime.deliveryState,locale)}</p>
          <p>{ {ar:'الإدراج في قائمة الإرسال لا يثبت التسليم.',en:'Queuing does not prove delivery.',fr:'La mise en file ne prouve pas la livraison.'}[locale]}</p>{a.runtime.errorCode&&<p style={{overflowWrap:'anywhere'}}>{codeText(a.runtime.errorCode,locale)}</p>}
          {a.runtime.canRequestRecovery&&<div className="actions">
            <label>{recovery.reason}<input value={reason} maxLength={500} disabled={busy} onChange={event=>setReason(event.target.value)}/></label>
            <button type="button" disabled={busy||[...reason.trim()].length<3} onClick={()=>void retry(a.id,a.runtime!.jobVersion)}>{recovery.submit}</button>
          </div>}</div>}
        <p>{aiLabels.knowledge}: {a.knowledgeVersion ?? '—'}</p><p style={{ overflowWrap: 'anywhere' }}>{aiLabels.sender}: {a.senderReason ? reasonKnown(a.senderReason) ? reasonText(a.senderReason,locale) : stateText(a.senderReason,locale) : unassessed}</p>
        <p>{aiLabels.availability}: {a.ownerAvailable === true ? aiLabels.yes : a.ownerAvailable === false ? aiLabels.no : unassessed}</p><p>{aiLabels.without}: {a.initialContactWithoutAgent === true ? aiLabels.yes : a.initialContactWithoutAgent === false ? aiLabels.no : unassessed}</p>
        {a.ownerAvailable === false && <p>{aiLabels.fallback}</p>}{a.blockers.length > 0 && <ul>{a.blockers.map(reason => <li key={reason} data-reason={reason}>{codeText(reason,locale)}</li>)}</ul>}</div>}
    </div>}
  </section>;
}
