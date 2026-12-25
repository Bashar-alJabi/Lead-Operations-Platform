import { stateText } from './state-text.js';
import { useEffect, useState } from 'react';
import { ApiError } from './api.js';

type Api = <T>(path: string, options?: RequestInit) => Promise<T>;
type Locale = 'ar'|'fr'|'en';
type Template = { id: string; name: string; language: string; category: string | null;
  status: string; body: string; bound: boolean; version: number };
const labels = {
  ar: { title: 'قوالب الحملة', explain: 'اختر القوالب المعتمدة التي يجوز استخدامها في محادثات هذه الحملة. يُعاد فحص الاعتماد والرقم المثبت عند الإرسال.',
    bind: 'السماح للحملة', unbind: 'إزالة السماح', empty: 'لا قوالب نصية لهذا الاتصال؛ أنشئها وزامنها من إعدادات Messaging.', more: 'المزيد' },
  fr: { title: 'Modèles de campagne', explain: 'Choisissez les modèles approuvés pour cette campagne. L’approbation et l’expéditeur fixé sont revérifiés avant l’envoi.',
    bind: 'Autoriser', unbind: 'Retirer', empty: 'Aucun modèle texte pour cette connexion. Créez et synchronisez-les dans Messagerie.', more: 'Plus' },
  en: { title: 'Campaign templates', explain: 'Choose approved templates allowed in this campaign. Approval and the pinned sender are checked again before sending.',
    bind: 'Allow', unbind: 'Remove', empty: 'No text templates for this connection. Create and sync them in Messaging setup.', more: 'More' },
} as const;
const readinessText={
  en:{missing:'Choose a verified campaign sender or configure the branch default.',invalid:'The configured sender cannot send. Review its connection and verification, or choose another authorized sender.',shared:'More than one shared fallback matches this branch. Ask a Super Admin to select one.',setup:'Open Messaging setup',help:'Ask a Super Admin for help if the sender uses an organization connection.',failed:'Could not load the campaign templates.'},
  fr:{missing:'Choisissez un expéditeur vérifié ou configurez le numéro par défaut de l’agence.',invalid:'Cet expéditeur ne peut pas envoyer. Vérifiez sa connexion et son état ou choisissez un autre expéditeur autorisé.',shared:'Plusieurs secours partagés correspondent à cette agence. Demandez à un super administrateur d’en choisir un.',setup:'Ouvrir la messagerie',help:'Demandez l’aide d’un super administrateur pour une connexion d’organisation.',failed:'Impossible de charger les modèles.'},
  ar:{missing:'اختر مرسلًا متحققًا للحملة أو اضبط المرسل الافتراضي للفرع.',invalid:'المرسل الحالي غير قادر على الإرسال. راجع الاتصال والتحقق أو اختر مرسلًا آخر مصرحًا به.',shared:'يوجد أكثر من مرسل مشترك احتياطي لهذا الفرع. اطلب من المسؤول العام اختيار واحد.',setup:'فتح إعدادات المراسلة',help:'اطلب مساعدة المسؤول العام إذا كان المرسل يستخدم اتصال المؤسسة.',failed:'تعذّر تحميل قوالب الحملة.'},
} as const;

export function senderReadinessMessage(locale:Locale,reason:string) {
  const copy=readinessText[locale];
  if(reason==='NO_SENDER')return copy.missing;
  if(reason==='SHARED_FALLBACK_AMBIGUOUS')return copy.shared;
  return copy.invalid;
}

export function CampaignTemplates({ campaignId, senderId, locale, api,role,onSetup }: {
  campaignId: string; senderId: string | null; locale: Locale; api: Api;role:string;onSetup:()=>void;
}) {
  const t = labels[locale];
  const copy=readinessText[locale];
  const [items, setItems] = useState<Template[]>([]);
  const [after, setAfter] = useState<string | null>(null);
  const [canManage, setCanManage] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [readiness,setReadiness]=useState<{status:'READY'|'NEEDS_SETUP';reason:string|null}|null>(null);
  const failureMessage=(failure:unknown)=>failure instanceof ApiError&&failure.status===429?failure.message:copy.failed;
  async function load(next?: string,signal?:AbortSignal) {
    const page = await api<{ items: Template[]; nextAfter: string | null; canManage: boolean;readiness:{status:'READY'|'NEEDS_SETUP';reason:string|null} }>(
      `/api/messaging/campaigns/${campaignId}/templates${next ? '?after=' + encodeURIComponent(next) : ''}`,signal?{signal}:undefined);
    if(signal?.aborted)return;
    setItems((current) => next ? [...current, ...page.items] : page.items);
    setAfter(page.nextAfter);
    setCanManage(page.canManage);
    setReadiness(page.readiness);
  }
  useEffect(() => { setItems([]); setAfter(null); setCanManage(false); setError('');setReadiness(null);
    const controller=new AbortController();
    void load(undefined,controller.signal).catch(failure=>{if(!controller.signal.aborted)setError(failureMessage(failure));});
    return ()=>controller.abort(); }, [campaignId, senderId, api]);
  async function toggle(item: Template) {
    setBusy(true); setError('');
    try { await api(`/api/messaging/campaigns/${campaignId}/templates/${item.id}`, {
      method: 'PUT', body: JSON.stringify({ version: item.version, bound: !item.bound }),
    }); await load(); }
    catch (failure) { setError(failureMessage(failure)); } finally { setBusy(false); }
  }
  return <section className="panel"><h3>{t.title}</h3><p>{t.explain}</p>
    {error && <p role="alert" className="error">{error}</p>}
    <ul>{items.map((item) => <li key={item.id}>{item.name} · {item.language} · {stateText(item.status,locale)}
      <p style={{ whiteSpace: 'pre-wrap' }}>{item.body}</p>
      {canManage && <button className="secondary" disabled={busy || (!item.bound && item.status !== 'APPROVED')}
        onClick={() => void toggle(item)}>{item.bound ? t.unbind : t.bind}</button>}</li>)}</ul>
    {readiness?.status==='NEEDS_SETUP' && <div role="status" data-sender-readiness={readiness.reason}>
      <p>{senderReadinessMessage(locale,readiness.reason??'')}</p>
      <button type="button" className="secondary" onClick={onSetup}>{copy.setup}</button>
      {role==='MANAGER'&&<small> {copy.help}</small>}
    </div>}
    {readiness?.status==='READY' && !items.length && <p>{t.empty}</p>}
    {after && <button className="secondary" onClick={() => void load(after).catch((failure) => setError(failureMessage(failure)))}>{t.more}</button>}
  </section>;
}
