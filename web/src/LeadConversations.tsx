import { CompactControls } from './CompactControls.js';
import { useEffect, useRef, useState } from 'react';
import { MessageAttachment, type Attachment } from './MessageAttachment';
import { leadLabel } from './LeadLabels.js';
import { attentionReasonLabel } from './notification-attention.js';
import { ExternalContact } from './ExternalContact.js';
import { VoiceRecorder } from './VoiceRecorder.js';
import { MessageDelivery } from './MessageDelivery';
import { ContactPermission, StopRequestNotice, type ContactConsent } from './ContactPermission';
import { reasonText } from './reason-text';
import { entryError } from './api.js';
import { ReplyNotice, type ReplyReadiness } from './ReplyReadiness.js';
import { stateText } from './state-text.js';
import { useVisibleRefresh } from './useVisibleRefresh.js';
import { TemplateButtons, type TemplateButton } from './TemplateButtons';
import { MessageSourceReference, type SourceReference } from './MessageSourceReference';
import { ConversationSummarySource } from './ConversationSummarySource';
import { ConversationCampaignKnowledge } from './ConversationCampaignKnowledge';
import { ConversationCopilotDrafts, ConversationCopilotRewrite } from './ConversationCopilotDrafts';
import { ConversationAIHistory } from './ConversationAIHistory';
import { ConversationAIHandoffs } from './ConversationAIHandoffs';
import {ConversationNotificationDelivery} from './ConversationNotificationDelivery';

type Api = <T>(path: string, options?: RequestInit) => Promise<T>;
type Locale = 'ar'|'fr'|'en';
type MediaKind = 'image'|'document'|'audio'|'video'|'sticker';
type MediaRule = { mimes:string[];maxBytes:number;caption:boolean;staticMaxBytes?:number;width?:number;height?:number };
const mediaNames = {
  ar:{ image:'صورة',document:'مستند PDF',audio:'صوت',video:'فيديو',sticker:'ملصق WebP' },
  fr:{ image:'Image',document:'Document PDF',audio:'Audio',video:'Vidéo',sticker:'Autocollant WebP' },
  en:{ image:'Image',document:'PDF document',audio:'Audio',video:'Video',sticker:'WebP sticker' },
};
const extensionMime:Record<string,string>={ jpg:'image/jpeg',jpeg:'image/jpeg',png:'image/png',pdf:'application/pdf',
  ogg:'audio/ogg',opus:'audio/ogg',mp3:'audio/mpeg',m4a:'audio/mp4',mp4:'video/mp4',webp:'image/webp' };
type Conversation = { id: string; sender_id: string; sender_name: string; participant_ref: string;
  sender_capabilities: { media?: string[];mediaRules?:Partial<Record<MediaKind,MediaRule>> };
  controller_type: string; controller_user_id: string | null; controller_name: string | null; state: string; version: number;
  needs_attention_reason: string | null; attention_blocks_reply?: boolean; reply?: ReplyReadiness | null; started_at: string; ai_control_enabled?:boolean;
  archived?:boolean; origin_branch?:string|null; origin_campaign?:string|null };
type Message = { id: string; direction: 'INBOUND'|'OUTBOUND'; author_type: string; body: string;
  message_kind: 'TEXT'|'TEMPLATE'|'ATTACHMENT'; attachment: Attachment | null;
  delivery_state: string; last_error_code: string | null; created_at: string;templateButtons:TemplateButton[];
  reply_to_message_id:string|null;reply_button_index:number|null;source_reference:SourceReference|null };
type AvailableTemplate = { id: string; name: string; language: string; body: string; parameterCount: number;headerParameterCount:0|1;
  components:{ type:'HEADER'|'BODY'|'FOOTER';format?:string;text?:string }[];buttons:TemplateButton[];urlParameterIndex:number|null;headerMediaKind:'image'|'video'|'document'|null };
type AttentionReview = { id: string; previous_reason: string; review_note: string;
  reviewer_name: string; created_at: string };
type PaymentLink={ id:string;methodName:string;amount:string;currency:string;customerUrl:string|null };
const paymentLabels={
  ar:{ title:'رابط الدفع المختار',note:'اختر المحادثة ثم أدرج الرابط صراحة. التجهيز لا يرسل رسالة ولا يمحو النص الحالي. خارج نافذة الرد استخدم قالبًا معتمدًا؛ سياسة الإرسال تبقى مطبقة.',insert:'إدراج رابط الدفع في النص',parameter:'استخدام رابط الدفع لهذا المتغير',url:'إدراج رابط الدفع في زر URL',clear:'إلغاء اختيار رابط الدفع',unavailable:'الرابط لم يعد متاحًا؛ حدّث طلبات الدفع.' },
  en:{ title:'Selected payment link',note:'Choose a conversation and insert the link explicitly. Preparation sends no message and preserves the current text. Outside the reply window, use an approved template; sending policy still applies.',insert:'Insert payment link into text',parameter:'Use payment link for this parameter',url:'Insert payment link in URL button',clear:'Clear selected payment link',unavailable:'The link is no longer available; refresh payment requests.' },
  fr:{ title:'Lien de paiement sélectionné',note:'Choisissez une conversation puis insérez le lien. La préparation n’envoie rien et conserve le texte existant. Hors de la fenêtre de réponse, utilisez un modèle approuvé ; la politique reste appliquée.',insert:'Insérer le lien dans le texte',parameter:'Utiliser le lien pour ce paramètre',url:'Insérer le lien dans le bouton URL',clear:'Effacer le lien sélectionné',unavailable:'Le lien n’est plus disponible ; actualisez les demandes.' },
};
const labels = {
  ar: { title: 'محادثات العميل', open: 'فتح محادثة WhatsApp', explain: 'فتح المحادثة يثبت رقم الإرسال ولا يرسل رسالة للعميل.',
    empty: 'لا توجد محادثات.', sender: 'الرقم المثبت', controller: 'المتحكم', state: 'الحالة', attention: 'تحتاج مراجعة', more: 'المزيد',
    messages: 'الرسائل', showMessages: 'عرض الرسائل', send: 'وضع الرسالة في قائمة الإرسال', draft: 'نص الرسالة',
    queued: 'تعني أن الرسالة محفوظة ولم يؤكد المزود إرسالها بعد.', noMessages: 'لا رسائل بعد.',
    customer: 'العميل', sendBlocked: 'يفحص الخادم الإذن والرقم والوقت من جديد عند كل إرسال.', arrived: 'وصلت رسالة جديدة من العميل', showArrived: 'عرضها',
    unknown: 'نتيجة الإرسال غير مؤكدة؛ راجع المزود قبل أي إعادة إرسال.',
    mode: 'نوع الرسالة', textMode: 'نص حر ضمن نافذة الرد', templateMode: 'قالب معتمد', template: 'القالب', noTemplates: 'لا قوالب معتمدة ومسموحة لهذه الحملة.', templateNote: 'يُفحص اعتماد القالب وسياسة الإرسال مرة أخرى قبل اتصال المزود.', takeover: 'تولّي المحادثة', takeoverReason: 'سبب التولّي' },
  fr: { title: 'Conversations client', open: 'Ouvrir une conversation WhatsApp',
    explain: 'L’ouverture fixe le numéro d’envoi sans envoyer de message au client.', empty: 'Aucune conversation.',
    sender: 'Expéditeur fixé', controller: 'Contrôleur', state: 'État', attention: 'À examiner', more: 'Plus',
    messages: 'Messages', showMessages: 'Voir les messages', send: 'Mettre en file d’envoi', draft: 'Texte du message',
    queued: 'signifie que le message est enregistré ; l’envoi n’est pas encore confirmé.', noMessages: 'Aucun message.',
    customer: 'Client', sendBlocked: 'Le serveur revérifie l’autorisation, le numéro et l’heure à chaque envoi.', arrived: 'Nouveau message du client', showArrived: 'Afficher',
    unknown: 'Résultat incertain ; vérifiez chez le fournisseur avant toute nouvelle tentative.',
    mode: 'Type de message', textMode: 'Texte libre dans la fenêtre de réponse', templateMode: 'Modèle approuvé', template: 'Modèle', noTemplates: 'Aucun modèle approuvé autorisé pour cette campagne.', templateNote: 'L’approbation et la politique sont revérifiées avant l’envoi.', takeover: 'Prendre la conversation', takeoverReason: 'Motif de prise en charge' },
  en: { title: 'Customer conversations', open: 'Open WhatsApp conversation',
    explain: 'Opening pins the sender and sends no customer message.', empty: 'No conversations.',
    sender: 'Pinned sender', controller: 'Controller', state: 'State', attention: 'Needs attention', more: 'More',
    messages: 'Messages', showMessages: 'View messages', send: 'Queue message', draft: 'Message text',
    queued: 'means the message is saved but the provider has not confirmed sending it.', noMessages: 'No messages yet.',
    customer: 'Customer', sendBlocked: 'The server checks permission, number and time again on every send.', arrived: 'New message from the customer', showArrived: 'Show it',
    unknown: 'Send outcome unknown; check with the provider before trying again.',
    mode: 'Message type', textMode: 'Freeform text in reply window', templateMode: 'Approved template', template: 'Template', noTemplates: 'No approved templates allowed for this campaign.', templateNote: 'Template approval and sending policy are checked again before contacting the provider.', takeover: 'Take over conversation', takeoverReason: 'Takeover reason' },
} as const;

export function LeadConversations({ leadId, lifecycle, role, actorId, locale, api,paymentIntentId,onClearPayment,onClosed,onSeen,active,initialConversationId }: { leadId: string; lifecycle: string;
  role: 'SUPER_ADMIN'|'MANAGER'|'AGENT'; actorId: string; locale: Locale; api: Api;paymentIntentId:string|null;onClearPayment:()=>void;onClosed:()=>void;onSeen:()=>void;active:boolean;initialConversationId?:string }) {
  const t = labels[locale];
  const [items, setItems] = useState<Conversation[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [consent, setConsent] = useState<ContactConsent | null>(null);

  const selectedRef = useRef<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [loadingMessages,setLoadingMessages]=useState(false);
  const [contextOpen,setContextOpen]=useState(false);
  const messageViewport=useRef<HTMLDivElement>(null);
  const messagePosition=useRef<{bottom:true}|{height:number;top:number}|null>(null);
  const messageRevision=useRef(0);
  const seenMessage=useRef('');
  const [arrived,setArrived]=useState(false);
  const [messageCursor, setMessageCursor] = useState<string | null>(null);
  const [draft, setDraft] = useState('');
  const textDraft=useRef('');
  const [sendMode, setSendMode] = useState<'TEXT'|'TEMPLATE'|'ATTACHMENT'>('TEXT');
  const [uploadFile, setUploadFile] = useState<File | null>(null);
  const [uploadKind,setUploadKind]=useState<MediaKind>('image');
  const [uploadKey, setUploadKey] = useState(() => crypto.randomUUID());
  const [uploadedAttachment, setUploadedAttachment] = useState<Attachment | null>(null);
  const [templates, setTemplates] = useState<AvailableTemplate[]>([]);
  const [templateAfter, setTemplateAfter] = useState<string | null>(null);
  const [templateId, setTemplateId] = useState('');
  const [templateParameters, setTemplateParameters] = useState<string[]>([]);
  const [headerParameter,setHeaderParameter]=useState('');
  const [urlParameter,setUrlParameter]=useState('');
  const selectedTemplate=templates.find((item)=>item.id===templateId);
  const missingTemplateParameter=templateParameters.some((value)=>!value.trim()) || (selectedTemplate?.headerParameterCount===1 && !headerParameter.trim())
    || (selectedTemplate && selectedTemplate.urlParameterIndex!==null && !urlParameter.trim())
    || (selectedTemplate?.headerMediaKind && uploadedAttachment?.mediaKind!==selectedTemplate.headerMediaKind);
  const templateButtons=selectedTemplate?.buttons.map((button)=>button.type==='URL' && button.url.endsWith('{{1}}') && urlParameter
    ? { ...button,url:button.url.replace(/\{\{1\}\}$/,()=>urlParameter) } : button) ?? [];
  const templatePreview=selectedTemplate?.components.map((part)=>part.type==='HEADER'
    ? part.format==='TEXT' ? part.text!.replace(/\{\{1\}\}/g,()=>headerParameter || '{{1}}') : `[${part.format}]` : part.type==='BODY'
      ? part.text!.replace(/\{\{([1-9]\d*)\}\}/g,(match,index:string)=>templateParameters[Number(index)-1] || match) : part.text).join('\n\n');
  const [sendKey, setSendKey] = useState(() => crypto.randomUUID());
  const [submitted, setSubmitted] = useState(false);
  const [takeoverReason, setTakeoverReason] = useState('');
  const [returnReason, setReturnReason] = useState('');
  const [closeReason,setCloseReason]=useState('');
  const aiReturn={ar:{action:'إعادة التحكم إلى AI',reason:'سبب إعادة التحكم إلى AI'},
    en:{action:'Return control to AI',reason:'Reason to return control to AI'},
    fr:{action:'Rendre le contrôle à l’IA',reason:'Motif du retour à l’IA'}}[locale];
  const closeLabels={ar:{action:'إغلاق المحادثة',reason:'سبب إغلاق المحادثة'},
    en:{action:'Close conversation',reason:'Reason for closing the conversation'},
    fr:{action:'Clore la conversation',reason:'Motif de clôture de la conversation'}}[locale];
  const [reviewNote, setReviewNote] = useState('');
  const [reviewConfirmed, setReviewConfirmed] = useState(false);
  const [attentionReviews, setAttentionReviews] = useState<AttentionReview[]>([]);
  const [reviewBefore, setReviewBefore] = useState<string | null>(null);
  const [paymentLink,setPaymentLink]=useState<PaymentLink|null>(null);
  const paymentSelectionRef=useRef<string|null>(null);const paymentPanelRef=useRef<HTMLDivElement|null>(null);
  useEffect(()=> {
    paymentSelectionRef.current=paymentIntentId;setPaymentLink(null);
    if(!paymentIntentId)return;
    let active=true;
    void api<PaymentLink>(`/api/leads/${leadId}/payment-link-requests/${paymentIntentId}`).then((link)=> {
      if(!active)return;setPaymentLink(link);paymentPanelRef.current?.scrollIntoView({ block:'center' });
    }).catch((failure)=>{ if(active)setError(String(failure)); });
    return ()=>{ active=false; };
  },[leadId,paymentIntentId]);
  async function insertPaymentLink(target:'TEXT'|'URL'|number) {
    const id=selectedRef.current;const intentId=paymentIntentId;if(!id || !intentId)return;
    setBusy(true);setError('');
    try {
      // Re-read current scoped availability before inserting. This is preparation, never a provider send.
      const link=await api<PaymentLink>(`/api/leads/${leadId}/payment-link-requests/${intentId}`);
      if(selectedRef.current!==id || paymentSelectionRef.current!==intentId)return;
      setPaymentLink(link);const url=link.customerUrl;if(!url)throw new Error(paymentLabels[locale].unavailable);
      if(target==='TEXT') {
        const body=draft.includes(url) ? draft : draft ? draft+'\n'+url : url;
        if(body.length>20000)throw entryError('MESSAGE_BODY_TOO_LONG');setDraft(body);
      }else if(target==='URL') {
        const button=selectedTemplate?.buttons.find((b)=>b.type==='URL' && b.url.endsWith('{{1}}'));
        if(!button || button.type!=='URL')throw entryError('PAYMENT_TEMPLATE_URL_INCOMPATIBLE');
        const base=button.url.slice(0,-5);
        if(!url.startsWith(base) || !url.slice(base.length))throw entryError('PAYMENT_TEMPLATE_URL_INCOMPATIBLE');
        setUrlParameter(url.slice(base.length));
      }else {
        if(url.length>512)throw entryError('TEMPLATE_PARAMETER_TOO_LONG');
        setTemplateParameters((values)=>values.map((value,index)=>index===target ? url : value));
      }
      setSendKey(crypto.randomUUID());setSubmitted(false);
    }catch(failure) { setError(String(failure)); }finally { setBusy(false); }
  }
  async function load(next?: string) {
    const page = await api<{ items: Conversation[]; nextCursor: string | null }>(
      `/api/leads/${leadId}/conversations${next ? '?cursor=' + encodeURIComponent(next) : ''}`);
    setItems((current) => next ? [...current, ...page.items] : page.items);
    setCursor(page.nextCursor);
    return page.items;
  }
  async function loadConsent() {
    setConsent(await api<ContactConsent>(`/api/leads/${leadId}/messaging-consent`));
  }
  useEffect(() => {
    let active=true;
    setItems([]); setConsent(null); setCursor(null); setError('');
    selectedRef.current = null; setSelectedId(null); setMessages([]); setMessageCursor(null);
    setUploadFile(null); setUploadedAttachment(null); setUploadKey(crypto.randomUUID());
    setAttentionReviews([]); setReviewBefore(null);
    void load().then(items=>{
      const current=items.find(item=>item.id===initialConversationId)
        ??items.find(item=>!item.archived&&item.state!=='CLOSED')??items.find(item=>!item.archived);
      if(active&&current&&!selectedRef.current)return chooseConversation(current.id,current.archived===true);
    }).catch((failure) => {if(active)setError(String(failure));});
    void loadConsent().catch((failure) => setError(String(failure)));
    return ()=>{active=false;messageRevision.current++;};
  }, [leadId]);
  // Closing or reopening the lead ends or resumes its conversations, so the open thread is read again.
  const shownLifecycle=useRef(lifecycle);
  useEffect(() => {
    if(shownLifecycle.current===lifecycle)return;
    shownLifecycle.current=lifecycle;
    void load().then(()=>selectedRef.current ? loadMessages(selectedRef.current) : undefined).catch(failure=>setError(String(failure)));
  }, [lifecycle]);
  async function open() {
    setBusy(true); setError('');
    try { const result = await api<{ id: string }>(`/api/leads/${leadId}/conversations`, { method: 'POST' });
      await load(); await chooseConversation(result.id); }
    catch (failure) { setError(String(failure)); } finally { setBusy(false); }
  }
  async function loadMessages(id: string, next?: string) {
    const revision=++messageRevision.current;
    setLoadingMessages(true);
    try {
      const [page,current]=await Promise.all([
        api<{items:Message[];nextCursor:string|null}>(`/api/conversations/${id}/messages${next?'?cursor='+encodeURIComponent(next):''}`),
        next?null:api<{conversation:Conversation}>(`/api/conversations/${id}`),
      ]);
      if(selectedRef.current!==id||revision!==messageRevision.current)return;
      if(current)setItems(prior=>prior.map(item=>item.id===id?current.conversation:item));
      const viewport=messageViewport.current;
      messagePosition.current=next&&viewport?{height:viewport.scrollHeight,top:viewport.scrollTop}:{bottom:true};
      setMessages(previous=>next?[...previous,...page.items.filter(item=>!previous.some(known=>known.id===item.id))]:page.items);
      setMessageCursor(page.nextCursor);
    } finally {if(revision===messageRevision.current)setLoadingMessages(false);}
  }
  // Someone who reads the conversation must see a new message without asking for it. Drafts, older pages and the reading position stay.
  async function refreshConversation() {
    const id=selectedRef.current,revision=messageRevision.current;
    if(!id||busy)return;
    try {
      const [page,current]=await Promise.all([
        api<{items:Message[];nextCursor:string|null}>(`/api/conversations/${id}/messages`),
        api<{conversation:Conversation}>(`/api/conversations/${id}`),
      ]);
      if(selectedRef.current!==id||revision!==messageRevision.current)return;
      setItems(prior=>prior.map(item=>item.id===id?current.conversation:item));
      const viewport=messageViewport.current;
      const atEnd=!viewport||viewport.scrollHeight-viewport.scrollTop-viewport.clientHeight<48;
      const added=page.items.some(item=>!messages.some(known=>known.id===item.id));
      if(added&&atEnd)messagePosition.current={bottom:true};
      if(added&&!atEnd&&page.items.some(item=>item.direction==='INBOUND'&&!messages.some(known=>known.id===item.id)))setArrived(true);
      // More than a page arrived meanwhile: start again from the newest page instead of leaving a silent gap.
      const connected=!messages.length||page.items.some(item=>messages.some(known=>known.id===item.id));
      const next=connected?[...page.items,...messages.filter(known=>!page.items.some(item=>item.id===known.id))]:page.items;
      if(JSON.stringify(next)!==JSON.stringify(messages))setMessages(next);
      if(!connected||!messages.length)setMessageCursor(page.nextCursor);
      await markSeen(id,next);
    } catch { /* The next refresh tries again. An explicit action still shows its own error. */ }
  }
  async function markSeen(id:string,shown:Message[]) {
    const newest=shown.find(item=>item.direction==='INBOUND')?.id;
    const conversation=items.find(item=>item.id===id);
    if(!active||document.hidden||!newest||seenMessage.current===newest||!conversation||conversation.archived
      ||role!=='AGENT'&&conversation.controller_user_id!==actorId)return;
    seenMessage.current=newest;
    try { if((await api<{marked:number}>(`/api/conversations/${id}/seen`,{method:'POST'})).marked)onSeen(); }
    catch { if(seenMessage.current===newest)seenMessage.current=''; }
  }
  useVisibleRefresh(active&&selectedId!==null&&!items.some(item=>item.id===selectedId&&item.archived),refreshConversation);
  useEffect(()=>{if(active&&selectedId&&messages.length)void markSeen(selectedId,messages);},[active,selectedId,messages]);
  useEffect(()=>{
    const viewport=messageViewport.current,position=messagePosition.current;
    if(!viewport||!position)return;
    viewport.scrollTop='bottom' in position?viewport.scrollHeight:position.top+viewport.scrollHeight-position.height;
    messagePosition.current=null;
  },[messages]);
  async function chooseConversation(id: string, archived = items.some(item=>item.id===id&&item.archived)) {
    if (selectedRef.current===id) {
      await Promise.all([loadMessages(id),archived ? Promise.resolve() : loadTemplates(id),role==='AGENT' ? Promise.resolve() : loadAttentionReviews(id)]);
      return;
    }
    selectedRef.current = id; setSelectedId(id); setMessages([]); setMessageCursor(null); setArrived(false);
    textDraft.current='';setDraft('');setContextOpen(false);setSendMode('TEXT');setTemplates([]);setTemplateAfter(null);setTemplateId('');
    setUploadFile(null); setUploadedAttachment(null); setUploadKey(crypto.randomUUID());
    setTemplateParameters([]);setHeaderParameter('');setUrlParameter('');
    setAttentionReviews([]); setReviewBefore(null); setReviewNote(''); setReviewConfirmed(false); setReturnReason(''); setCloseReason('');
    setSendKey(crypto.randomUUID()); setSubmitted(false); setError('');
    await Promise.all([loadMessages(id), archived ? Promise.resolve() : loadTemplates(id),
      role === 'AGENT' ? Promise.resolve() : loadAttentionReviews(id)]);
  }
  async function loadAttentionReviews(id: string, before?: string) {
    const page = await api<{ items: AttentionReview[]; nextBefore: string | null }>(
      `/api/conversations/${id}/attention-reviews${before ? '?before=' + encodeURIComponent(before) : ''}`);
    if (selectedRef.current !== id) return;
    setAttentionReviews((current) => before ? [...current, ...page.items] : page.items);
    setReviewBefore(page.nextBefore);
  }
  async function loadTemplates(id: string, next?: string) {
    const page = await api<{ items: AvailableTemplate[]; nextAfter: string | null }>(
      `/api/conversations/${id}/available-templates${next ? '?after=' + encodeURIComponent(next) : ''}`);
    if (selectedRef.current !== id) return;
    setTemplates((current) => next ? [...current, ...page.items] : page.items);
    setTemplateAfter(page.nextAfter);
  }
  async function sendMessage() {
    if (!selectedId || (sendMode === 'TEXT' ? !draft.trim() : sendMode === 'ATTACHMENT' ? !uploadedAttachment
      : !templateId || missingTemplateParameter)) return;
    setBusy(true); setError('');
    setSubmitted(true);
    try {
      await api(`/api/conversations/${selectedId}/messages`, { method: 'POST', body: JSON.stringify({
        ...(sendMode === 'TEXT' ? { body: draft } : sendMode === 'ATTACHMENT'
          ? { attachmentId: uploadedAttachment!.id, body: draft } : { templateId,
          ...(selectedTemplate?.headerMediaKind ? { attachmentId:uploadedAttachment!.id } : {}),
          templateParameters,...(selectedTemplate?.headerParameterCount===1 ? { templateHeaderParameter:headerParameter } : {}),
          ...(selectedTemplate && selectedTemplate.urlParameterIndex!==null ? { templateUrlParameter:urlParameter } : {}) }), idempotencyKey: sendKey,
      }) });
      setDraft(''); setTemplateId(''); setTemplateParameters([]);setHeaderParameter('');setUrlParameter('');setSendKey(crypto.randomUUID()); setSubmitted(false);
      setUploadFile(null); setUploadedAttachment(null); setUploadKey(crypto.randomUUID());
      await loadMessages(selectedId);
    } catch (failure) {
      setError(String(failure));
      if (selectedRef.current === selectedId) await loadMessages(selectedId).catch(() => {});
    } finally { setBusy(false); }
  }
  async function uploadAttachment() {
    if (!selectedId || !uploadFile) return;
    const id = selectedId;
    setBusy(true); setError('');
    try {
      const mime=mediaRule?.mimes.includes(uploadFile.type) ? uploadFile.type
        : extensionMime[uploadFile.name.split('.').at(-1)?.toLowerCase() ?? ''] ?? uploadFile.type;
      if (!mediaRule?.mimes.includes(mime)) throw entryError('MEDIA_TYPE_UNSUPPORTED');
      if (uploadFile.size>mediaRule.maxBytes) throw entryError('MEDIA_PROVIDER_SIZE_INVALID');
      const query = new URLSearchParams({ kind:uploadKind, mime, key: uploadKey });
      const value = await api<Attachment>(`/api/conversations/${id}/attachments?${query}`, { method: 'POST',
        headers: { 'content-type': 'application/octet-stream' }, body: uploadFile });
      if (selectedRef.current === id) setUploadedAttachment(value);
    } catch (failure) { setError(String(failure)); } finally { setBusy(false); }
  }
  const selected = items.find((item) => item.id === selectedId);
  const archived = selected?.archived === true;
  const archiveLabel = locale==='ar' ? 'سجل الفرع الأصلي · للقراءة فقط' :
    locale==='fr' ? 'Historique de l’agence d’origine · lecture seule' : 'Original branch history · read-only';
  const mediaKinds=Object.keys(selected?.sender_capabilities?.mediaRules ?? {}) as MediaKind[];
  const mediaRule=selected?.sender_capabilities?.mediaRules?.[uploadKind];
  useEffect(()=> {
    if (mediaKinds.length && !mediaKinds.includes(uploadKind)) {
      setUploadKind(mediaKinds[0]!);setUploadFile(null);setUploadedAttachment(null);setDraft('');
      setUploadKey(crypto.randomUUID());setSendKey(crypto.randomUUID());setSubmitted(false);
    }
  },[selectedId,mediaKinds.join(',')]);
  const canCompose = !archived && selected?.controller_type === 'HUMAN' && selected.controller_user_id === actorId
    && selected.state === 'HUMAN_ACTIVE' && !selected.attention_blocks_reply && lifecycle === 'OPEN';
  function changeMode(mode: typeof sendMode) {
    if(sendMode==='TEXT')textDraft.current=draft;
    setSendMode(mode); setDraft(mode==='TEXT'?textDraft.current:''); setSendKey(crypto.randomUUID()); setSubmitted(false);
    setUploadFile(null);setUploadedAttachment(null);setUploadKey(crypto.randomUUID());
  }
  const reviewable = !archived && selected && ['SEND_OUTCOME_UNKNOWN','DELIVERY_FAILED','TEMPLATE_CHANGED']
    .includes(selected.needs_attention_reason ?? '') && role !== 'AGENT';
  async function acknowledgeAttention() {
    if (!selected || !reviewable || !reviewConfirmed || reviewNote.trim().length < 10) return;
    setBusy(true); setError('');
    try {
      await api(`/api/conversations/${selected.id}/attention/acknowledge`, { method: 'POST',
        body: JSON.stringify({ version: selected.version,
          expectedReason: selected.needs_attention_reason, reviewNote: reviewNote.trim(), reviewConfirmed: true }),
      });
      setReviewNote(''); setReviewConfirmed(false);
      await Promise.all([load(), loadAttentionReviews(selected.id)]);
    } catch (failure) { setError(String(failure)); } finally { setBusy(false); }
  }
  async function takeover() {
    if (!selected || !takeoverReason.trim()) return;
    setBusy(true); setError('');
    try {
      await api(`/api/conversations/${selected.id}/takeover`, { method: 'POST', body: JSON.stringify({
        version: selected.version, reason: takeoverReason.trim(),
      }) });
      setTakeoverReason(''); await load();
    } catch (failure) { setError(String(failure)); } finally { setBusy(false); }
  }
  async function returnToAI() {
    if(!selected||returnReason.trim().length<3)return;
    setBusy(true);setError('');
    try{
      await api(`/api/conversations/${selected.id}/return-to-ai`,{method:'POST',body:JSON.stringify({
        version:selected.version,reason:returnReason.trim(),
      })});
      setReturnReason('');await load();
    }catch(failure){setError(String(failure));}finally{setBusy(false);}
  }
  async function closeConversation() {
    if(!selected||closeReason.trim().length<3)return;
    setBusy(true);setError('');
    try{
      await api(`/api/conversations/${selected.id}/close`,{method:'POST',body:JSON.stringify({
        version:selected.version,reason:closeReason.trim(),
      })});
      setCloseReason('');onClosed();await load();
    }catch(failure){setError(String(failure));}finally{setBusy(false);}
  }
  return <section className="panel conversation-panel"><h3>{t.title}</h3><p>{t.explain}</p>
    {error && <p role="alert" className="error">{error}</p>}
    {consent && <StopRequestNotice consent={consent} locale={locale} api={api} onDecided={async () => { await Promise.all([loadConsent(), load()]); }} />}
    {paymentIntentId && <div className="panel payment-message-selection" ref={paymentPanelRef}><h4>{paymentLabels[locale].title}</h4><p>{paymentLabels[locale].note}</p>
      {paymentLink && <><p>{paymentLink.methodName} · <bdi>{paymentLink.amount} {paymentLink.currency}</bdi></p>
        {paymentLink.customerUrl ? <p style={{ overflowWrap:'anywhere' }}><bdi>{paymentLink.customerUrl}</bdi></p> : <p role="status">{paymentLabels[locale].unavailable}</p>}</>}
      <button className="secondary" disabled={busy} onClick={onClearPayment}>{paymentLabels[locale].clear}</button>
    </div>}
    <button disabled={busy || lifecycle !== 'OPEN'} onClick={() => void open()}>{t.open}</button>
    {!items.length && <p>{t.empty}</p>}
    <div className="table-scroll"><table><thead><tr><th>{t.sender}</th><th>{t.controller}</th><th>{t.state}</th><th>{t.attention}</th><th></th></tr></thead>
      <tbody>{items.map((item) => <tr key={item.id} data-selected={selectedId===item.id}><td>{item.sender_name}{item.archived &&
        <small className="muted"> · {item.origin_branch} / {item.origin_campaign} · {archiveLabel}</small>}</td>
        <td>{leadLabel(item.controller_type,locale)}{item.controller_name && ` · ${item.controller_name}`}</td>
        <td>{leadLabel(item.state,locale)}</td><td>{item.needs_attention_reason ? attentionReasonLabel(item.needs_attention_reason,locale) : '—'}</td><td><button className="link"
          onClick={() => void chooseConversation(item.id).catch((failure) => setError(String(failure)))}>{t.showMessages}</button></td></tr>)}</tbody></table></div>
    {cursor && <button className="secondary" onClick={() => void load(cursor).catch((failure) => setError(String(failure)))}>{t.more}</button>}
    {selectedId && <div className="panel conversation-workspace"><header className="conversation-heading"><h4>{t.messages}</h4>
      {selected&&<span className="badge">{leadLabel(selected.controller_type,locale)} · {leadLabel(selected.state,locale)}</span>}
      {!archived&&<button type="button" className="secondary" aria-expanded={contextOpen} onClick={()=>setContextOpen(open=>!open)}>
        {{ar:'المساعد والسجل',en:'Copilot and history',fr:'Copilote et historique'}[locale]}
      </button>}</header>
      {!archived&&selected?.needs_attention_reason&&<p className="attention" role="status">{attentionReasonLabel(selected.needs_attention_reason,locale)}</p>}
      {archived ? <p>{archiveLabel} · {selected?.origin_branch} / {selected?.origin_campaign}</p> :
        <ConversationNotificationDelivery key={'notice-'+selectedId} conversationId={selectedId} locale={locale} api={api} role={role}/>}
      {reviewable && <div className="panel"><h5>{locale === 'ar' ? 'مراجعة سبب المنع' : locale === 'fr' ? 'Examen du blocage' : 'Review attention'}</h5>
        <p>{attentionReasonLabel(selected.needs_attention_reason ?? '',locale)} · {locale === 'ar' ? 'تحقق من حالة الرسالة لدى المزود قبل الإقرار. لا يعيد هذا الإجراء إرسالها ولا يغير سجل التسليم.' :
          locale === 'fr' ? 'Vérifiez le résultat chez le fournisseur. Cette action ne renvoie pas le message et ne change pas son historique.' :
            'Check the provider outcome first. This action neither resends the message nor changes its delivery record.'}</p>
        <label>{locale === 'ar' ? 'ملاحظة المراجعة' : locale === 'fr' ? 'Note de vérification' : 'Review note'}
          <textarea value={reviewNote} minLength={10} maxLength={2000} disabled={busy}
            onChange={(event) => setReviewNote(event.target.value)} /></label>
        <label className="check-row"><input type="checkbox" checked={reviewConfirmed} disabled={busy}
          onChange={(event) => setReviewConfirmed(event.target.checked)} />
          {locale === 'ar' ? 'راجعت النتيجة وأقر بإزالة سبب المنع' : locale === 'fr' ? 'J’ai vérifié le résultat' : 'I reviewed the outcome'}</label>
        <button disabled={busy || !reviewConfirmed || reviewNote.trim().length < 10}
          onClick={() => void acknowledgeAttention()}>{locale === 'ar' ? 'حفظ المراجعة' : locale === 'fr' ? 'Enregistrer' : 'Record review'}</button>
      </div>}
      {role !== 'AGENT' && attentionReviews.length > 0 && <div className="panel"><h5>{locale === 'ar' ? 'سجل المراجعات' : locale === 'fr' ? 'Historique des examens' : 'Review history'}</h5>
        <ul>{attentionReviews.map((review) => <li key={review.id}>{attentionReasonLabel(review.previous_reason,locale)} · {review.reviewer_name} · {new Date(review.created_at).toLocaleString(locale)}
          <p>{review.review_note}</p></li>)}</ul>
        {reviewBefore && <button className="secondary" disabled={busy}
          onClick={() => void loadAttentionReviews(selectedId, reviewBefore).catch((failure) => setError(String(failure)))}>{t.more}</button>}
      </div>}
      {!archived && selected?.state !== 'CLOSED' && <CompactControls key={'actions-'+selectedId} label={{ar:'إجراءات المحادثة',en:'Conversation actions',fr:'Actions de conversation'}[locale]}>
      <div className="actions"><label>{t.takeoverReason}
        <input value={takeoverReason} minLength={3} maxLength={500} onChange={(event) => setTakeoverReason(event.target.value)} />
      </label><button className="secondary" disabled={busy || takeoverReason.trim().length < 3}
        onClick={() => void takeover()}>{t.takeover}</button></div>
      {selected?.ai_control_enabled&&selected.state==='HUMAN_ACTIVE'&&selected.controller_type==='HUMAN'&&lifecycle==='OPEN'
        &&(role!=='AGENT'||selected.controller_user_id===actorId)&&<div className="actions" data-conversation-ai-return>
        <label>{aiReturn.reason}<input value={returnReason} minLength={3} maxLength={500} onChange={event=>setReturnReason(event.target.value)} /></label>
        <button className="secondary" disabled={busy||returnReason.trim().length<3} onClick={()=>void returnToAI()}>{aiReturn.action}</button>
      </div>}
      {!archived&&selected?.state==='HUMAN_ACTIVE'&&selected.controller_type==='HUMAN'&&selected.controller_user_id===actorId&&
        <div className="actions" data-conversation-close>
          <label>{closeLabels.reason}<input value={closeReason} minLength={3} maxLength={500}
            onChange={event=>setCloseReason(event.target.value)} /></label>
          <button className="secondary" disabled={busy||closeReason.trim().length<3}
            onClick={()=>void closeConversation()}>{closeLabels.action}</button>
        </div>}
      </CompactControls>}
      {!archived&&selected&&<ExternalContact key={selectedId} locale={locale} api={api} conversationId={selectedId}
        revision={selected.version} onRecorded={onClosed}/>}
      <div className="conversation-layout" data-archived={archived} data-context-open={contextOpen}>
      <div className="conversation-thread">
      {!messages.length && <p role="status">{loadingMessages?{ar:'جارٍ تحميل الرسائل',en:'Loading messages',fr:'Chargement des messages'}[locale]:t.noMessages}</p>}
      <div className="conversation-message-viewport" ref={messageViewport} tabIndex={messages.length?0:undefined} aria-label={t.messages}>
      {messageCursor && <button className="secondary" disabled={busy||loadingMessages}
        onClick={() => void loadMessages(selectedId, messageCursor).catch((failure) => setError(String(failure)))}>
        {{ar:'تحميل الرسائل الأقدم',en:'Load older messages',fr:'Charger les messages précédents'}[locale]}
      </button>}
      <ul className="conversation-messages">{messages.slice().reverse().map((message) => <li key={message.id} id={'message-'+message.id} data-direction={message.direction} data-author={message.author_type}>
        <div className="message-meta">
        <strong>{message.direction === 'INBOUND' ? t.customer : leadLabel(message.author_type,locale)}</strong>
        {' · '}{leadLabel(message.delivery_state,locale)}{message.last_error_code && ` · ${reasonText(message.last_error_code,locale)}`}
        {' · '}<time dateTime={message.created_at}>{new Date(message.created_at).toLocaleString(locale)}</time></div>
        <p className="message-body" dir="auto">{message.body}</p>
        <MessageSourceReference reference={message.source_reference} locale={locale} />
        {message.templateButtons?.length ? <TemplateButtons buttons={message.templateButtons} /> : null}
        {message.reply_to_message_id && <small><a href={'#message-'+message.reply_to_message_id}>
          {locale==='ar' ? 'رد على زر القالب' : locale==='fr' ? 'Réponse au bouton du modèle' : 'Template button reply'}
          {' '+((message.reply_button_index ?? 0)+1)}</a></small>}
        {message.attachment && <MessageAttachment key={`${message.attachment.id}:${message.attachment.version}`}
          attachment={message.attachment} locale={locale} canRetry={!archived && role !== 'AGENT'} api={api} />}
        {message.delivery_state === 'UNKNOWN' && <p role="alert">{t.unknown}</p>}
        {message.direction === 'OUTBOUND' && <MessageDelivery
          key={`${message.id}:${message.delivery_state}:${message.last_error_code}`}
          conversationId={selectedId} messageId={message.id} locale={locale} api={api}
          refresh={() => loadMessages(selectedId)} />}
      </li>)}</ul>
      </div>
      {arrived && <p className="conversation-arrived" role="status">{t.arrived} <button type="button" className="link" onClick={()=>{
        const viewport=messageViewport.current;if(viewport)viewport.scrollTop=viewport.scrollHeight;setArrived(false);
      }}>{t.showArrived}</button></p>}
      {!archived && selected?.reply && <ReplyNotice reply={selected.reply} templateMode={sendMode==='TEMPLATE'} locale={locale}
        onTemplate={canCompose&&!busy ? ()=>changeMode('TEMPLATE') : undefined}/>}
      {canCompose && <form className="workflow-form conversation-composer" onSubmit={(event) => { event.preventDefault(); void sendMessage(); }}>
        <label>{t.mode}<select aria-label={t.mode} value={sendMode} disabled={busy} onChange={(event) => changeMode(event.target.value as typeof sendMode)}><option value="TEXT">{t.textMode}</option><option value="TEMPLATE">{t.templateMode}</option>
          {mediaKinds.length ? <option value="ATTACHMENT">{locale === 'ar' ? 'مرفق ضمن نافذة الرد' : locale === 'fr' ? 'Pièce jointe dans la fenêtre de réponse' : 'Attachment in reply window'}</option> : null}</select></label>
        {sendMode === 'TEXT' ? <><label>{t.draft}<textarea aria-label={t.draft} required maxLength={20000} value={draft} disabled={busy}
          onChange={(event) => { setDraft(event.target.value);
            if (submitted) { setSendKey(crypto.randomUUID()); setSubmitted(false); } }} /></label>
          {selected && <ConversationCopilotRewrite conversationId={selectedId} conversationVersion={selected.version} draft={draft} locale={locale}
            api={api} disabled={busy||submitted} onApply={(original,text)=>{
              if(selectedRef.current===selectedId)setDraft(current=>current===original?text:current);
            }}/>}</>
          : sendMode === 'TEMPLATE' ? <label>{t.template}<select aria-label={t.template} required value={templateId} disabled={busy} onChange={(event) => {
            setTemplateId(event.target.value);
            const chosen=templates.find((item)=>item.id===event.target.value);
            setUploadFile(null);setUploadedAttachment(null);setUploadKey(crypto.randomUUID());
            if (chosen?.headerMediaKind) setUploadKind(chosen.headerMediaKind);
            setHeaderParameter('');setUrlParameter('');
            setTemplateParameters(Array(templates.find((item) => item.id === event.target.value)?.parameterCount ?? 0).fill(''));
            setSendKey(crypto.randomUUID()); setSubmitted(false);
          }}><option value="">{t.template}</option>{templates.map((item) => <option key={item.id} value={item.id}>
            {item.name} · {item.language}</option>)}</select></label>
          : <><label>{locale === 'ar' ? 'نوع المرفق' : locale === 'fr' ? 'Type de pièce jointe' : 'Attachment type'}
            <select aria-label={locale === 'ar' ? 'نوع المرفق' : locale === 'fr' ? 'Type de pièce jointe' : 'Attachment type'} value={uploadKind} disabled={busy} onChange={(event)=> {
              setUploadKind(event.target.value as MediaKind);setUploadFile(null);setUploadedAttachment(null);setDraft('');
              setUploadKey(crypto.randomUUID());setSendKey(crypto.randomUUID());setSubmitted(false);
            }}>{mediaKinds.map((kind)=><option key={kind} value={kind}>{mediaNames[locale][kind]}</option>)}</select></label>
            <p>{mediaRule?.mimes.join(' / ')} · {locale==='ar' ? 'أقصى حجم' : locale==='fr' ? 'Taille maximale' : 'Maximum size'}: {mediaRule ? (mediaRule.maxBytes/1024/1024).toFixed(2) : '—'} MiB
              {uploadKind==='audio' ? ' · OGG/Opus, MP3, M4A/AAC' : uploadKind==='video' ? ' · MP4/H.264 · AAC ≤ 1' : ''}
              {uploadKind==='sticker' && mediaRule ? ` · ${mediaRule.width}×${mediaRule.height} · static ≤ ${(mediaRule.staticMaxBytes ?? 0)/1024} KiB` : ''}</p>
            {active&&uploadKind==='audio'&&mediaRule&&<VoiceRecorder key={selectedId} locale={locale} mimes={mediaRule.mimes}
              maxBytes={mediaRule.maxBytes} disabled={busy} onRecording={file=>{
                setUploadFile(file);setUploadedAttachment(null);setUploadKey(crypto.randomUUID());
                setSendKey(crypto.randomUUID());setSubmitted(false);
              }}/>}
            <label>{locale === 'ar' ? 'الملف' : locale === 'fr' ? 'Fichier' : 'File'}
            <input key={uploadKind} type="file" accept={(mediaRule?.mimes ?? []).join(',') + (uploadKind==='audio' ? ',.opus,.m4a' : '')} disabled={busy || !mediaRule} onChange={(event) => {
              setUploadFile(event.target.files?.[0] ?? null); setUploadedAttachment(null); setUploadKey(crypto.randomUUID());
              setSendKey(crypto.randomUUID()); setSubmitted(false);
            }} /></label>{uploadFile&&<small dir="auto">{uploadFile.name}</small>}
            <button type="button" className="secondary" disabled={busy || !uploadFile || Boolean(uploadedAttachment)}
              onClick={() => void uploadAttachment()}>{locale === 'ar' ? 'رفع وفحص الملف' : locale === 'fr' ? 'Charger et analyser' : 'Upload and scan'}</button>
            {uploadedAttachment && <MessageAttachment key={uploadedAttachment.id} attachment={uploadedAttachment} locale={locale} api={api} />}
            {mediaRule?.caption ? <label>{locale === 'ar' ? 'تعليق اختياري' : locale === 'fr' ? 'Légende facultative' : 'Optional caption'}
              <textarea aria-label={locale === 'ar' ? 'تعليق اختياري' : locale === 'fr' ? 'Légende facultative' : 'Optional caption'} value={draft} maxLength={1024} disabled={busy} onChange={(event) => { setDraft(event.target.value);
                if (submitted) { setSendKey(crypto.randomUUID()); setSubmitted(false); } }} /></label>
              : <p>{locale==='ar' ? 'هذا النوع لا يدعم تعليقاً. أرسل أي نص برسالة مستقلة.' : locale==='fr' ? 'Ce type ne prend pas de légende. Envoyez le texte dans un message séparé.' : 'This type has no caption. Send any text as a separate message.'}</p>}</>}
        {sendMode==='TEXT' && paymentIntentId && <button type="button" className="secondary" disabled={busy || !paymentLink?.customerUrl}
          onClick={()=>void insertPaymentLink('TEXT')}>{paymentLabels[locale].insert}</button>}
        {sendMode === 'TEMPLATE' && <p style={{ whiteSpace:'pre-wrap' }}>{templatePreview ?? t.noTemplates} {t.templateNote}</p>}
        {sendMode==='TEMPLATE' && selectedTemplate?.headerMediaKind && <>
          <p>{mediaNames[locale][selectedTemplate.headerMediaKind]} · {mediaRule?.mimes.join(' / ')} · {mediaRule ? (mediaRule.maxBytes/1024/1024).toFixed(2) : '—'} MiB</p>
          <label>{locale==='ar' ? 'ملف عنوان القالب للعميل' : locale==='fr' ? 'Fichier d’en-tête client' : 'Customer template header file'}
            <input key={templateId} type="file" accept={mediaRule?.mimes.join(',')} disabled={busy || !mediaRule} onChange={(event)=> {
              setUploadFile(event.target.files?.[0] ?? null);setUploadedAttachment(null);setUploadKey(crypto.randomUUID());setSendKey(crypto.randomUUID());setSubmitted(false);
            }} /></label>
          <button type="button" className="secondary" disabled={busy || !uploadFile || !mediaRule || Boolean(uploadedAttachment)} onClick={()=>void uploadAttachment()}>
            {locale==='ar' ? 'رفع وفحص الملف' : locale==='fr' ? 'Charger et analyser' : 'Upload and scan'}</button>
          {uploadedAttachment && <MessageAttachment key={uploadedAttachment.id} attachment={uploadedAttachment} locale={locale} api={api} />}
        </>}
        {sendMode==='TEMPLATE' && templateButtons.length ? <TemplateButtons buttons={templateButtons} /> : null}
        {sendMode==='TEMPLATE' && selectedTemplate && selectedTemplate.urlParameterIndex!==null && <label>
          {locale==='ar' ? 'قيمة لاحقة URL' : locale==='fr' ? 'Valeur du suffixe URL' : 'URL suffix value'}
          <input required maxLength={2000} value={urlParameter} disabled={busy} onChange={(event)=> {
            setUrlParameter(event.target.value);if (submitted) { setSendKey(crypto.randomUUID());setSubmitted(false); }
          }} /></label>}
        {sendMode==='TEMPLATE' && selectedTemplate && selectedTemplate.urlParameterIndex!==null && paymentIntentId && <button type="button" className="secondary" disabled={busy || !paymentLink?.customerUrl}
          onClick={()=>void insertPaymentLink('URL')}>{paymentLabels[locale].url}</button>}
        {sendMode==='TEMPLATE' && selectedTemplate?.headerParameterCount===1 && <label>
          {locale==='ar' ? 'قيمة متغير HEADER' : locale==='fr' ? 'Valeur du paramètre HEADER' : 'HEADER parameter value'}
          <input required maxLength={60} value={headerParameter} disabled={busy} onChange={(event)=> {
            setHeaderParameter(event.target.value);if (submitted) { setSendKey(crypto.randomUUID());setSubmitted(false); }
          }} /></label>}
        {sendMode === 'TEMPLATE' && templateParameters.map((value, index) =>
          <label key={`${templateId}-${index}`}>{locale === 'ar' ? 'قيمة المتغير' : locale === 'fr' ? 'Valeur du paramètre' : 'Parameter'} {index + 1}
            <input aria-label={(locale === 'ar' ? 'قيمة المتغير' : locale === 'fr' ? 'Valeur du paramètre' : 'Parameter')+' '+(index+1)} required maxLength={512} value={value} disabled={busy} onChange={(event) => {
              setTemplateParameters((current) => current.map((item, position) => position === index ? event.target.value : item));
              if (submitted) { setSendKey(crypto.randomUUID()); setSubmitted(false); }
            }} />{paymentIntentId && <button type="button" className="secondary" disabled={busy || !paymentLink?.customerUrl}
              onClick={()=>void insertPaymentLink(index)}>{paymentLabels[locale].parameter} {index+1}</button>}</label>)}
        {sendMode === 'TEMPLATE' && templateAfter && <button type="button" className="secondary" disabled={busy}
          onClick={() => selectedId && void loadTemplates(selectedId, templateAfter).catch((failure) => setError(String(failure)))}>{t.more}</button>}
        <button disabled={busy || (sendMode === 'TEXT' ? !draft.trim() : sendMode === 'ATTACHMENT' ? !uploadedAttachment
          : !templateId || missingTemplateParameter) || lifecycle !== 'OPEN' || selected?.state !== 'HUMAN_ACTIVE'
          || Boolean(selected.attention_blocks_reply)}>{t.send}</button>
      </form>}<p className="conversation-footnote">“{stateText('QUEUED',locale)}” {t.queued} {t.sendBlocked}</p>
      </div>
      {!archived&&contextOpen&&<aside className="conversation-context" aria-label={locale==='ar'?'المساعد وسجل المحادثة':locale==='fr'?'Copilote et historique':'Copilot and conversation history'}>
        <ConversationSummarySource key={selectedId} conversationId={selectedId} locale={locale} api={api} humanActive={selected?.controller_type==='HUMAN' && selected?.state==='HUMAN_ACTIVE'} revision={messages.map(m=>m.id+':'+m.delivery_state).join(',')} />
        <ConversationCampaignKnowledge key={'knowledge-'+selectedId} conversationId={selectedId} locale={locale} api={api} humanActive={selected?.controller_type==='HUMAN' && selected?.state==='HUMAN_ACTIVE'} />
        {canCompose && selected && <ConversationCopilotDrafts key={'drafts-'+selectedId} conversationId={selectedId}
          conversationVersion={selected.version} locale={locale} api={api}
          canApply={sendMode==='TEXT' && !busy && !submitted && !draft.trim()}
          onApply={text=>{if(selectedRef.current===selectedId)setDraft(current=>current.trim()?current:text);}} />}
        <ConversationAIHistory key={'ai-history-'+selectedId} conversationId={selectedId} locale={locale} api={api} revision={[selected?.version,selected?.state,selected?.controller_type,...messages.map(m=>m.id+':'+m.delivery_state)].join(',')} />
        <ConversationAIHandoffs key={'ai-handoffs-'+selectedId} conversationId={selectedId} locale={locale} api={api}
          revision={[selected?.version,selected?.state,selected?.controller_type,...messages.map(m=>m.id+':'+m.delivery_state)].join(',')} />
      </aside>}
      </div>
    </div>}
    {consent && <ContactPermission leadId={leadId} consent={consent} locale={locale} api={api} onSaved={async()=>{await Promise.all([loadConsent(),load()]);}} />}
  </section>;
}
