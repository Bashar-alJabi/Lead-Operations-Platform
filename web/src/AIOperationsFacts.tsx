import { codeOf } from './api.js';
import { useEffect,useState } from 'react';
import { isOperationsMissingDataQuestion } from '../../src/ai/operations-missing-question.js';

type Locale = 'ar'|'en'|'fr';
type Api = <T>(path: string, options?: RequestInit)=>Promise<T>;
type Campaign = { id:string;name:string };
type Question = { key:string } & Record<Locale,string>;
type Filters = { question:string;branchId?:string;campaignId?:string;from?:string;to?:string;cursor?:string;afterOwner?:string;leadId?:string };
type Lead = { id:string;campaign_name:string;branch_name:string;contact_name:string|null;created_at:string };
type Performance = { aiContacted:string;humanContacted:string;customerResponded:string;converted:string;conversionConfigured:string;
  aiAttempts:string;humanAttempts:string };
type Answer = { source:'PLATFORM_ANALYTICS';key:string;count:string;timezone:string;asOf:string;from:string|null;to:string|null;performance:Performance|null;items:Lead[];nextCursor:string|null;
  owners:{id:string;name:string;overdueTasks:string}[];nextOwner:string|null };
type TopicAnswer = {source:'CONVERSATION_ANALYSIS';analyzed:number;inspected:number;limited:boolean;
  topics:{topic:keyof typeof topicLabels.en;count:number;leads:{id:string;name:string|null}[]}[]};
type MissingAnswer = {source:'PLATFORM_LEAD';leadId:string;restricted:boolean;
  missingFields:{id:string;label:string;stage:'LEAD_CREATION'|'CLOSE'|'ENROLLMENT';applicableNow:boolean}[];
  missingQuestions:{id:string;label:string}[]};
const missingCopy={
  en:{id:'Lead ID',heading:'Missing lead data',restricted:'Your permissions prevent assessing some requirements.',
    empty:'No missing data among the requirements you can view.',qualification:'Qualification',required:'Required now',
    stages:{LEAD_CREATION:'Lead creation',CLOSE:'Closing',ENROLLMENT:'Enrollment'},notFound:'No lead is available with that ID in your current scope.'},
  ar:{id:'معرّف العميل المحتمل',heading:'البيانات الناقصة في العميل المحتمل',restricted:'صلاحياتك لا تتيح تقييم بعض المتطلبات.',
    empty:'لا توجد بيانات ناقصة ضمن المتطلبات التي يمكنك الاطلاع عليها.',qualification:'التأهيل',required:'مطلوب حاليًا',
    stages:{LEAD_CREATION:'إنشاء العميل المحتمل',CLOSE:'إغلاق العميل المحتمل',ENROLLMENT:'التسجيل'},notFound:'لا توجد عميل محتمل متاحة بهذا المعرّف في نطاقك الحالي.'},
  fr:{id:'Identifiant du prospect',heading:'Données manquantes du prospect',restricted:'Vos droits limitent l’évaluation de certaines exigences.',
    empty:'Aucune donnée manquante parmi les exigences auxquelles vous avez accès.',qualification:'Qualification',required:'Requis maintenant',
    stages:{LEAD_CREATION:'Création du prospect',CLOSE:'Clôture',ENROLLMENT:'Inscription'},notFound:'Aucun prospect ne correspond à cet identifiant dans votre périmètre actuel.'},
} as const;
const topicLabels={
  en:{PRICING_QUESTION:'Pricing questions',SCHEDULE_QUESTION:'Schedule questions',ENROLLMENT_QUESTION:'Enrollment questions',INFORMATION_QUESTION:'Information requests',PRICE_OBJECTION:'Price objections',SCHEDULE_OBJECTION:'Scheduling objections',OTHER_CONCERN:'Other concerns',OTHER:'Other'},
  ar:{PRICING_QUESTION:'أسئلة الأسعار',SCHEDULE_QUESTION:'أسئلة المواعيد',ENROLLMENT_QUESTION:'أسئلة التسجيل',INFORMATION_QUESTION:'طلبات المعلومات',PRICE_OBJECTION:'اعتراضات السعر',SCHEDULE_OBJECTION:'اعتراضات المواعيد',OTHER_CONCERN:'مخاوف أخرى',OTHER:'أخرى'},
  fr:{PRICING_QUESTION:'Questions sur les prix',SCHEDULE_QUESTION:'Questions sur les dates',ENROLLMENT_QUESTION:'Questions sur l’inscription',INFORMATION_QUESTION:'Demandes d’information',PRICE_OBJECTION:'Objections sur le prix',SCHEDULE_OBJECTION:'Objections sur les dates',OTHER_CONCERN:'Autres préoccupations',OTHER:'Autre'},
} as const;
const topicCopy={
  en:{heading:'Analysis of conversation topics',sample:(a:string,b:string)=>`Analyzed ${a} of ${b} excerpts in the sample.`,limited:'Limited to the latest 40 matching inbound messages.',empty:'No questions or objections identified in this sample.',disabled:'Conversation analysis is unavailable while live AI transfer is disabled.',profile:'The campaign needs an active Analysis profile.',
    performance:(total:string,staff:string,ai:string,replied:string)=>`In this cohort of ${total} ${total==='1'?'lead':'leads'}, staff contacted ${staff} and AI contacted ${ai}. Customer replies came from ${replied}.`},
  ar:{heading:'تحليل موضوعات المحادثات',sample:(a:string,b:string)=>`حُلّلت ${a} من ${b} مقتطفات في العينة.`,limited:'العينة محدودة بأحدث 40 رسالة واردة مطابقة.',empty:'لم يُحدّد التحليل أسئلة أو اعتراضات في هذه العينة.',disabled:'تحليل المحادثات غير متاح ما دام النقل الحي لبيانات AI معطّلًا.',profile:'تحتاج الحملة إلى ملف Analysis نشط.',
    performance:(total:string,staff:string,ai:string,replied:string)=>`من أصل ${total} عميل محتمل في هذه الفترة، تواصل الموظفون مع ${staff} وتواصل AI مع ${ai}. رد أصحاب ${replied} عملاء محتملون.`},
  fr:{heading:'Analyse des sujets de conversation',sample:(a:string,b:string)=>`${a} extraits analysés sur ${b} dans l’échantillon.`,limited:'Limité aux 40 derniers messages entrants correspondants.',empty:'Aucune question ni objection relevée dans cet échantillon.',disabled:'L’analyse est indisponible tant que le transfert IA réel est désactivé.',profile:'La campagne nécessite un profil Analysis actif.',
    performance:(total:string,staff:string,ai:string,replied:string)=>`Sur ${total} prospects, le personnel en a contacté ${staff} et l’IA ${ai}. ${replied} prospects ont répondu.`},
} as const;

const labels = {
  ar: { title:'مساعد العمليات', question:'السؤال التشغيلي', examples:'أسئلة مدعومة', branch:'الفرع', campaign:'الحملة', all:'النطاق المتاح',
    from:'من', to:'إلى', ask:'اعرض النتيجة', source:'المصدر · تحليلات المنصة', matching:'العملاء المحتملون المطابقون', period:'فترة إنشاء العملاء المحتملين',
    allDates:'كل التواريخ', at:'حسب البيانات حتى', lead:'العميل المحتمل', more:'المزيد من العملاء المحتملين', moreCampaigns:'المزيد من الحملات',
    unsupported:'جرّب سؤالًا عن أحد المواضيع المدعومة، أو اختر مثالًا.', chooseCampaign:'اختر الحملة المراد تلخيصها.',
    owners:'متابعات متأخرة حسب الوكيل', moreOwners:'المزيد من الوكلاء', noOwners:'لا متابعات متأخرة لوكلاء في هذا النطاق.',
    dateConflict:'يعتمد سؤال اليوم على الفترة الحالية للفرع. امسح التواريخ المحددة.', performance:'أداء الحملة',
    aiContacted:'عملاء محتملون تواصل معها AI', humanContacted:'عملاء محتملون تواصل معها موظف', customerResponded:'عملاء محتملون ردّ أصحابها',
    converted:'تحويلات', conversionConfigured:'عملاء محتملون ينطبق عليها تعريف التحويل', aiAttempts:'محاولات AI', humanAttempts:'محاولات الموظفين' },
  en: { title:'Operations Assistant', question:'Operational question', examples:'Supported questions', branch:'Branch', campaign:'Campaign',all:'Available scope',
    from:'From', to:'To', ask:'Show answer', source:'Source · Platform analytics', matching:'Matching leads', period:'Lead creation period',
    allDates:'All dates', at:'Data as of', lead:'Lead', more:'More leads', moreCampaigns:'More campaigns',
    unsupported:'Ask about a supported topic or choose an example.', chooseCampaign:'Choose the campaign to summarize.',
    owners:'Overdue follow-ups by agent', moreOwners:'More agents', noOwners:'No agent follow-ups are overdue in this scope.',
    dateConflict:'Today uses the current branch date. Clear the selected dates.', performance:'Campaign performance',
    aiContacted:'Leads contacted by AI', humanContacted:'Leads contacted by staff', customerResponded:'Leads that replied',
    converted:'Conversions', conversionConfigured:'Leads with a conversion definition', aiAttempts:'AI attempts', humanAttempts:'Staff attempts' },
  fr: { title:'Assistant opérationnel', question:'Question opérationnelle', examples:'Questions disponibles', branch:'Agence', campaign:'Campagne',all:'Périmètre disponible',
    from:'Du', to:'Au', ask:'Afficher la réponse', source:'Source · Analyses de la plateforme', matching:'Prospects correspondants', period:'Période de création des prospects',
    allDates:'Toutes les dates', at:'Données au', lead:'Prospect', more:'Plus de prospects', moreCampaigns:'Plus de campagnes',
    unsupported:'Posez une question sur un sujet pris en charge ou choisissez un exemple.', chooseCampaign:'Sélectionnez la campagne à résumer.',
    owners:'Suivis en retard par agent', moreOwners:'Plus d’agents', noOwners:'Aucun suivi d’agent en retard dans ce périmètre.',
    dateConflict:'La question du jour utilise la date de l’agence. Effacez les dates sélectionnées.', performance:'Performance de la campagne',
    aiContacted:'Prospects contactés par l’IA', humanContacted:'Prospects contactés par le personnel', customerResponded:'Prospects ayant répondu',
    converted:'Conversions', conversionConfigured:'Prospects avec une définition de conversion', aiAttempts:'Tentatives de l’IA', humanAttempts:'Tentatives du personnel' },
};

export function AIOperationsFacts({ locale,api,branches,onOpenLead }: {
  locale:Locale;api:Api;branches:Array<{id:string;name:string}>;onOpenLead:(id:string)=>void;
}) {
  const t=labels[locale],analysis=topicCopy[locale],missing=missingCopy[locale];
  const [questions,setQuestions]=useState<Question[]>([]);
  const [campaigns,setCampaigns]=useState<Campaign[]>([]);
  const [campaignCursor,setCampaignCursor]=useState<string|null>(null);
  const [question,setQuestion]=useState('');
  const [branchId,setBranchId]=useState('');
  const [campaignId,setCampaignId]=useState('');
  const [from,setFrom]=useState('');
  const [to,setTo]=useState('');
  const [answer,setAnswer]=useState<Answer|null>(null);
  const [topicAnswer,setTopicAnswer]=useState<TopicAnswer|null>(null);
  const [leadId,setLeadId]=useState('');
  const [leadSearch,setLeadSearch]=useState('');
  const [leadChoices,setLeadChoices]=useState<{id:string;contact_name:string|null;campaign_name:string}[]>([]);
  const [leadSearchLoading,setLeadSearchLoading]=useState(false);
  const [missingAnswer,setMissingAnswer]=useState<MissingAnswer|null>(null);
  const [error,setError]=useState('');
  const own:Record<string,string>={ OPERATIONS_QUESTION_UNSUPPORTED:t.unsupported,AI_LIVE_DATA_TRANSFER_DISABLED:analysis.disabled,
    AI_ANALYSIS_PROFILE_REQUIRED:analysis.profile,
    OPERATIONS_CAMPAIGN_REQUIRED:t.chooseCampaign,OPERATIONS_DATE_CONFLICT:t.dateConflict,LEAD_NOT_FOUND:missing.notFound };
  const say=(failure:unknown)=>own[codeOf(failure)]??String(failure);
  const [busy,setBusy]=useState(false);

  const campaignList=(cursor?:string)=>`/api/campaigns?${new URLSearchParams({...(branchId?{branchId}:{}),...(cursor?{cursor}:{})})}`;
  useEffect(()=>{
    const controller=new AbortController();
    void api<{items:Question[]}>('/api/ai/operations/questions',{signal:controller.signal}).then(page=>setQuestions(page.items))
      .catch(failure=>{if(!controller.signal.aborted)setError(say(failure));});
    return ()=>controller.abort();
  },[api]);
  useEffect(()=>{
    const controller=new AbortController();
    void api<{items:Campaign[];nextCursor:string|null}>(campaignList(),{signal:controller.signal}).then(page=>{
      if(!controller.signal.aborted){setCampaigns(page.items);setCampaignCursor(page.nextCursor);}
    }).catch(failure=>{if(!controller.signal.aborted)setError(say(failure));});
    return ()=>controller.abort();
  },[api,branchId]);

  const missingData=isOperationsMissingDataQuestion(question);
  const chooser={
    ar:{search:'بحث عن عميل بالاسم أو الهاتف',pick:'العميل المحتمل',empty:'لا سجلات مطابقة',waiting:'جارٍ البحث',hint:'تجيب الأداة عن الأسئلة التشغيلية المدعومة من بيانات المنصة.'},
    en:{search:'Find a lead by name or phone',pick:'Lead',empty:'No matching records',waiting:'Searching',hint:'The assistant uses platform data to answer supported operations questions.'},
    fr:{search:'Rechercher par nom ou téléphone',pick:'Prospect',empty:'Aucun enregistrement correspondant',waiting:'Recherche en cours',hint:'L’assistant répond aux questions opérationnelles prises en charge à partir des données de la plateforme.'},
  }[locale];
  useEffect(()=>{
    if(!missingData||leadSearch.trim().length<2)return;
    const request=new AbortController();
    const timer=window.setTimeout(()=>{
      setLeadSearchLoading(true);
      const query=new URLSearchParams({q:leadSearch.trim(),limit:'10',...(campaignId?{campaignId}:{}),...(branchId?{branchId}:{})});
      void api<{items:typeof leadChoices}>('/api/leads?'+query,{signal:request.signal}).then(result=>{
        if(!request.signal.aborted)setLeadChoices(result.items);
      }).catch(failure=>{if(!request.signal.aborted)setError(say(failure));})
        .finally(()=>{if(!request.signal.aborted)setLeadSearchLoading(false);});
    },280);
    return ()=>{window.clearTimeout(timer);request.abort();};
  },[api,missingData,leadSearch,branchId,campaignId]);
  function clearAnswer(){setAnswer(null);setTopicAnswer(null);setMissingAnswer(null);setError('');}
  async function ask(cursor?:string,afterOwner?:string) {
    setBusy(true);setError('');
    const filters:Filters={question,branchId:branchId||undefined,campaignId:campaignId||undefined,cursor,afterOwner};
    try {
      if(missingData)filters.leadId=leadId.trim();
      else {
        if (from) filters.from=new Date(from).toISOString();
        if (to) filters.to=new Date(to).toISOString();
      }
      const result=await api<Answer|TopicAnswer|MissingAnswer>('/api/ai/operations/facts',{method:'POST',body:JSON.stringify(filters)});
      setAnswer(result.source==='PLATFORM_ANALYTICS'?result:null);
      setTopicAnswer(result.source==='CONVERSATION_ANALYSIS'?result:null);
      setMissingAnswer(result.source==='PLATFORM_LEAD'?result:null);
    } catch (failure) {clearAnswer();setError(say(failure));}
    finally {setBusy(false);}
  }
  async function moreCampaigns(cursor:string){
    setBusy(true);
    try {
      const page=await api<{items:Campaign[];nextCursor:string|null}>(campaignList(cursor));
      setCampaigns(current=>[...current,...page.items]);setCampaignCursor(page.nextCursor);
    } catch(failure){setError(say(failure));} finally {setBusy(false);}
  }

  const fmt=(instant:string)=>answer?new Intl.DateTimeFormat(locale,{dateStyle:'medium',timeStyle:'short',timeZone:answer.timezone})
    .format(new Date(instant)):instant;
  const number=(value:string)=>new Intl.NumberFormat(locale).format(BigInt(value));
  return <section className="panel" data-operations-facts><h2>{t.title}</h2>
    {error&&<p className="error" role="alert">{error}</p>}
    <p>{chooser.hint}</p>
    <form className="workflow-form operations-query" onSubmit={event=>{event.preventDefault();void ask();}}>
      <label className="operations-question">{t.question}<input value={question} maxLength={240} required disabled={busy}
        onChange={event=>{setQuestion(event.target.value);clearAnswer();}} /></label>
      <label>{t.examples}<select value="" disabled={busy} onChange={event=>{
        const example=questions.find(item=>item.key===event.target.value);
        if(example){setQuestion(example[locale]);if(example.key==='LEADS_TODAY'){setFrom('');setTo('');}clearAnswer();}
      }}><option value="">{t.examples}</option>{questions.map(item=><option key={item.key} value={item.key}>{item[locale]}</option>)}</select></label>
      {branches.length>0&&<label>{t.branch}<select value={branchId} disabled={busy} onChange={event=>{
        setBranchId(event.target.value);setCampaignId('');setCampaigns([]);setCampaignCursor(null);setLeadId('');setLeadChoices([]);clearAnswer();
      }}><option value="">{t.all}</option>{branches.map(branch=><option key={branch.id} value={branch.id}>{branch.name}</option>)}</select></label>}
      <label>{t.campaign}<select value={campaignId} disabled={busy} onChange={event=>{setCampaignId(event.target.value);setLeadId('');setLeadChoices([]);clearAnswer();}}>
        <option value="">{t.all}</option>{campaigns.map(campaign=><option key={campaign.id} value={campaign.id}>{campaign.name}</option>)}</select></label>
      {missingData ? <>
        <label>{chooser.search}<input type="search" value={leadSearch} maxLength={200} disabled={busy} onChange={event=>{
          setLeadSearch(event.target.value);setLeadChoices([]);setLeadId('');setLeadSearchLoading(false);clearAnswer();
        }}/></label>
        <label>{chooser.pick}<select value={leadId} required disabled={busy||leadChoices.length===0} onChange={event=>{setLeadId(event.target.value);clearAnswer();}}>
          <option value="">{leadSearchLoading?chooser.waiting:leadSearch.trim().length>=2&&!leadChoices.length?chooser.empty:chooser.pick}</option>
          {leadChoices.map(item=><option value={item.id} key={item.id}>{item.contact_name??chooser.pick} · {item.campaign_name}</option>)}
        </select></label>
      </> : <>
        <label>{t.from}<input type="datetime-local" value={from} disabled={busy} onChange={event=>{setFrom(event.target.value);clearAnswer();}} /></label>
        <label>{t.to}<input type="datetime-local" value={to} disabled={busy} onChange={event=>{setTo(event.target.value);clearAnswer();}} /></label>
      </>}
      <button disabled={busy||question.trim().length<3||missingData&&!leadId}>{t.ask}</button>
    </form>
    {campaignCursor&&<button className="secondary" disabled={busy} onClick={()=>void moreCampaigns(campaignCursor)}>{t.moreCampaigns}</button>}
    {missingAnswer&&<section className="operations-result" data-operations-missing-data aria-live="polite">
      <h3>{missing.heading}</h3>
      {missingAnswer.restricted&&<p>{missing.restricted}</p>}
      {!missingAnswer.missingFields.length&&!missingAnswer.missingQuestions.length&&<p>{missing.empty}</p>}
      <ul>{missingAnswer.missingFields.map(field=><li key={field.id}><bdi>{field.label}</bdi> · {missing.stages[field.stage]}
        {field.applicableNow&&` · ${missing.required}`}</li>)}</ul>
      {missingAnswer.missingQuestions.length>0&&<><h4>{missing.qualification}</h4><ul>
        {missingAnswer.missingQuestions.map(question=><li key={question.id}><bdi>{question.label}</bdi></li>)}
      </ul></>}
      <button type="button" className="link" onClick={()=>onOpenLead(missingAnswer.leadId)}>{t.lead}</button>
    </section>}
    {topicAnswer&&<section className="operations-result" data-operations-topics aria-live="polite">
      <h3>{analysis.heading}</h3><p>{analysis.sample(number(String(topicAnswer.analyzed)),number(String(topicAnswer.inspected)))}</p>
      {topicAnswer.limited&&<p>{analysis.limited}</p>}
      {topicAnswer.topics.length===0&&<p>{analysis.empty}</p>}
      <ul className="timeline">{topicAnswer.topics.map(topic=><li key={topic.topic}>
        <span><strong>{topicLabels[locale][topic.topic]} · {number(String(topic.count))}</strong>
          {topic.leads.map(lead=><button type="button" className="link" key={lead.id} onClick={()=>onOpenLead(lead.id)}>{lead.name||t.lead}</button>)}</span>
      </li>)}</ul>
    </section>}
    {answer&&<div className="operations-result" aria-live="polite">
      <h3>{t.matching} · {number(answer.count)}</h3>
      <p>{t.source}</p>
      <p>{questions.find(item=>item.key===answer.key)?.[locale]}</p>
      <p>{t.period} · {answer.from||answer.to?`${answer.from?fmt(answer.from):'—'} → ${answer.to?fmt(answer.to):'—'}`:t.allDates} ({answer.timezone})</p>
      <small>{t.at} · {fmt(answer.asOf)}</small>
      {answer.performance&&<><h4>{t.performance}</h4><p>{analysis.performance(number(answer.count),number(answer.performance.humanContacted),
        number(answer.performance.aiContacted),number(answer.performance.customerResponded))}</p><div className="facts">
        {Object.entries(answer.performance).map(([key,value])=><div key={key}><small>{t[key as keyof Performance]}</small><strong>{number(value)}</strong></div>)}
      </div></>}
      {answer.key==='OVERDUE_BY_AGENT'&&<section data-operations-overdue-agents>
        <h4>{t.owners}</h4>
        {answer.owners.length ? <ul className="timeline">{answer.owners.map(owner=><li key={owner.id} data-overdue-agent={owner.id}>
          <span>{owner.name}</span><strong>{number(owner.overdueTasks)}</strong>
        </li>)}</ul> : <p>{t.noOwners}</p>}
        {answer.nextOwner&&<button className="secondary" disabled={busy} onClick={()=>void ask(undefined,answer.nextOwner!)}>{t.moreOwners}</button>}
      </section>}
      <ul className="timeline">{answer.items.map(lead=><li key={lead.id}>
        <span><button className="link" onClick={()=>onOpenLead(lead.id)}>{lead.contact_name||t.lead}</button>
          <small>{lead.branch_name} · {lead.campaign_name}</small></span><time>{fmt(lead.created_at)}</time></li>)}</ul>
      {answer.nextCursor&&<button className="secondary" disabled={busy} onClick={()=>void ask(answer.nextCursor!)}>{t.more}</button>}
    </div>}
  </section>;
}
