import { stateText } from './state-text.js';
import {useEffect,useRef,useState} from 'react';
import './achievement-analytics.css';

type Locale = 'ar'|'en'|'fr';
export type AnalyticsBasis = 'COHORT'|'ACHIEVEMENT';
export type AnalyticsPreset = 'TODAY'|'WEEK'|'MONTH'|'CUSTOM';
export type FinancialMode = 'LIVE'|'TEST';
export type AchievementMetric = 'ENROLLMENTS'|'PAYMENT_CONFIRMATIONS'|'BANK_SETTLEMENTS'|'COMPLETED_FOLLOW_UPS';
export type CalendarRange = {from:string;to:string;comparisonFrom:string;comparisonTo:string};
export type AchievementSelection = {metric:AchievementMetric;mode?:FinancialMode;currency?:string};
type Amount = {currency:string;amount:string;payments:string};
const financialKeys = {
  ENROLLMENTS:'enrollments',PAYMENT_CONFIRMATIONS:'paymentConfirmations',BANK_SETTLEMENTS:'bankSettlements',
} as const;
const financialMetrics = Object.keys(financialKeys) as (keyof typeof financialKeys)[];
type FinancialCounts = Record<typeof financialKeys[keyof typeof financialKeys],string>&{mode:FinancialMode};
type Counts = {completedFollowUps:string;financialByMode:FinancialCounts[]};
type Bucket = {from:string;to:string;comparisonFrom:string|null;comparisonTo:string|null;current:Counts;comparison:Counts};
export type AchievementReport = Omit<Counts,'financialByMode'>&{
  timezone:string;period:CalendarRange;financialByMode:(FinancialCounts&{revenue:Amount[]})[];trend:Bucket[];
};
type RecordRow = {
  id:string;lead_id:string;event_at:string;mode:FinancialMode|null;currency:string|null;amount:string|null;
  archived:boolean;branch_name:string;campaign_name:string;contact_name:string|null;author_name:string|null;
};
export type AchievementRecords = {items:RecordRow[];nextCursor:string|null;timezone:string;period:CalendarRange};
export const performanceCopy = {
  en:{
    personal:'My performance',personalScope:'Currently assigned leads',cohort:'Lead creation cohort',achievement:'Achievement date',
    TODAY:'Today',WEEK:'This week',MONTH:'This month',CUSTOM:'Custom dates',from:'From',to:'To',timezone:'Reporting time zone',
    ENROLLMENTS:'Completed enrollments',PAYMENT_CONFIRMATIONS:'Payment confirmations',BANK_SETTLEMENTS:'Bank settlements',
    COMPLETED_FOLLOW_UPS:'Completed follow-ups',enrollmentDate:'Enrollment date',paymentDate:'Confirmation date',bankDate:'Verified settlement date',
    completionDate:'Completion date · actual human author',amounts:'Confirmed amounts',mode:'Financial mode',currency:'Currency',
    amount:'Exact amount',records:'Records',trend:'Performance over time',trendMetric:'Trend metric',current:'Selected period',previous:'Comparison period',
    chartData:'Chart data',viewData:'View chart data',dates:'Dates',value:'Count',event:'Event date',lead:'Lead',campaign:'Campaign',
    branch:'Branch',author:'Completed by',open:'Open lead',matching:'Matching records',more:'Next page',empty:'No records in this period.',
    protected:'Protected original record',definition:'About these numbers',
    note:'Each count measures events whose recorded date falls in the period. Confirmed amounts use the confirmation date and keep currencies and modes separate. Campaign conversion rates use the lead creation cohort.',
  },
  ar:{
    personal:'أدائي',personalScope:'العملاء المحتملون المسندون إليّ حاليًا',cohort:'دفعة إنشاء العملاء المحتملين',achievement:'تاريخ الإنجاز',
    TODAY:'اليوم',WEEK:'هذا الأسبوع',MONTH:'هذا الشهر',CUSTOM:'فترة مخصصة',from:'من',to:'إلى',timezone:'المنطقة الزمنية للتقرير',
    ENROLLMENTS:'التسجيلات المكتملة',PAYMENT_CONFIRMATIONS:'تأكيدات الدفع',BANK_SETTLEMENTS:'التسويات المصرفية',
    COMPLETED_FOLLOW_UPS:'المتابعات المكتملة',enrollmentDate:'تاريخ التسجيل',paymentDate:'تاريخ التأكيد',bankDate:'تاريخ التسوية المثبتة',
    completionDate:'تاريخ الإكمال بحسب الموظف الذي أنجزها',amounts:'المبالغ المؤكدة',mode:'الوضع المالي',currency:'العملة',
    amount:'المبلغ الدقيق',records:'السجلات',trend:'تطور الأداء',trendMetric:'مؤشر الرسم البياني',current:'الفترة المختارة',previous:'فترة المقارنة',
    chartData:'بيانات الرسم البياني',viewData:'عرض بيانات الرسم البياني',dates:'التواريخ',value:'العدد',event:'تاريخ الحدث',lead:'العميل المحتمل',campaign:'الحملة',
    branch:'الفرع',author:'أنجزها',open:'فتح العميل المحتمل',matching:'السجلات المطابقة',more:'الصفحة التالية',empty:'لا توجد سجلات في هذه الفترة.',
    protected:'سجل أصلي محمي',definition:'كيف تُحتسب هذه الأرقام',
    note:'يُحتسب كل حدث وفق تاريخه المسجل. تعتمد المبالغ المؤكدة على تاريخ التأكيد وتُعرض حسب العملة والوضع المالي. تعتمد نسب تحويل الحملات على دفعة إنشاء العملاء المحتملين.',
  },
  fr:{
    personal:'Mes performances',personalScope:'Prospects qui me sont actuellement attribués',cohort:'Cohorte de création',achievement:'Date de réalisation',
    TODAY:'Aujourd’hui',WEEK:'Cette semaine',MONTH:'Ce mois',CUSTOM:'Période personnalisée',from:'Du',to:'Au',timezone:'Fuseau horaire du rapport',
    ENROLLMENTS:'Inscriptions finalisées',PAYMENT_CONFIRMATIONS:'Confirmations de paiement',BANK_SETTLEMENTS:'Règlements bancaires',
    COMPLETED_FOLLOW_UPS:'Suivis terminés',enrollmentDate:'Date d’inscription',paymentDate:'Date de confirmation',bankDate:'Date du règlement vérifié',
    completionDate:'Date de réalisation · auteur humain',amounts:'Montants confirmés',mode:'Mode financier',currency:'Devise',
    amount:'Montant exact',records:'Dossiers',trend:'Évolution des performances',trendMetric:'Indicateur du graphique',current:'Période sélectionnée',previous:'Période de comparaison',
    chartData:'Données du graphique',viewData:'Voir les données du graphique',dates:'Dates',value:'Nombre',event:'Date de l’événement',lead:'Prospect',campaign:'Campagne',
    branch:'Agence',author:'Terminé par',open:'Ouvrir le prospect',matching:'Dossiers correspondants',more:'Page suivante',empty:'Aucun dossier sur cette période.',
    protected:'Dossier d’origine protégé',definition:'Calcul des indicateurs',
    note:'Chaque événement est compté selon sa date enregistrée. Les montants suivent la date de confirmation et sont ventilés par devise et par mode. Les taux de conversion suivent la cohorte de création.',
  },
} as const;

export function rangeLabel(locale:Locale,from:string,to:string) {
  const format=new Intl.DateTimeFormat(locale,{day:'numeric',month:'short',year:'numeric',timeZone:'UTC'});
  const start=new Date(from+'T00:00:00Z');
  return from===to?format.format(start):format.formatRange(start,new Date(to+'T00:00:00Z'));
}

function Trend({locale,report,count}:{locale:Locale;report:AchievementReport;count:(value:string)=>string}) {
  const t=performanceCopy[locale];
  const [metric,setMetric]=useState<AchievementMetric>('ENROLLMENTS');
  const [mode,setMode]=useState<FinancialMode>(report.financialByMode[0]!.mode);
  const financialMode=report.financialByMode.some(item=>item.mode===mode)?mode:report.financialByMode[0]!.mode;
  const metricValue=(bucket:Counts)=>metric==='COMPLETED_FOLLOW_UPS'?bucket.completedFollowUps:
    bucket.financialByMode.find(item=>item.mode===financialMode)?.[financialKeys[metric]]??'0';
  const values=report.trend.map(bucket=>({bucket,current:metricValue(bucket.current),
    previous:bucket.comparisonFrom?metricValue(bucket.comparison):null}));
  const maximum=Math.max(1,...values.flatMap(({current,previous})=>[Number(current),Number(previous??'0')]));
  const pct=(amount:string)=>Number(amount)/maximum*100+'%';
  const axisDate = new Intl.DateTimeFormat(locale,{day:'numeric',month:'short',timeZone:'UTC'});
  const dateTick = (day:string)=>axisDate.format(new Date(day+'T00:00:00Z'));
  return <section className="report-section achievement-trend">
    <header className="achievement-section-heading"><h3>{t.trend}</h3>
      <label>{t.trendMetric}<select value={metric} onChange={event=>setMetric(event.target.value as AchievementMetric)}>
        {[...financialMetrics,'COMPLETED_FOLLOW_UPS' as const].map(metric=><option key={metric} value={metric}>{t[metric]}</option>)}
      </select></label>
      {metric!=='COMPLETED_FOLLOW_UPS'&&report.financialByMode.length>1&&
        <label>{t.mode}<select value={financialMode} onChange={event=>setMode(event.target.value as FinancialMode)}>
          {report.financialByMode.map(item=><option key={item.mode} value={item.mode}>{stateText(item.mode,locale)}</option>)}
        </select></label>}
    </header>
    <div className="achievement-legend">
      <span>{t.current} · {rangeLabel(locale,report.period.from,report.period.to)}</span>
      <span>{t.previous} · {rangeLabel(locale,report.period.comparisonFrom,report.period.comparisonTo)}</span>
    </div>
    <div className="achievement-plot" aria-hidden="true">
      {values.map(({bucket,current,previous})=><div key={bucket.from}
        title={rangeLabel(locale,bucket.from,bucket.to)+' · '+count(current)+(previous===null?'':' / '+count(previous))}>
        <span style={{blockSize:pct(current)}}></span>{previous!==null&&<span style={{blockSize:pct(previous)}}></span>}
      </div>)}
    </div>
    <div className="achievement-axis" aria-hidden="true">
      <span>{dateTick(report.period.from)}</span>
      {report.period.to!==report.period.from&&<span>{dateTick(report.period.to)}</span>}
    </div>
    <details className="achievement-chart-data">
      <summary>{t.viewData}</summary>
      <div className="table-scroll"><table aria-label={t.chartData}>
        <thead><tr><th scope="col">{t.dates} · {t.current}</th><th scope="col">{t.value}</th>
          <th scope="col">{t.dates} · {t.previous}</th><th scope="col">{t.value}</th></tr></thead>
        <tbody>{values.map(({bucket,current,previous})=><tr key={bucket.from}>
          <td>{rangeLabel(locale,bucket.from,bucket.to)}</td><td>{count(current)}</td>
          <td>{bucket.comparisonFrom&&bucket.comparisonTo?rangeLabel(locale,bucket.comparisonFrom,bucket.comparisonTo):'—'}</td>
          <td>{previous===null?'—':count(previous)}</td>
        </tr>)}</tbody>
      </table></div>
    </details>
  </section>;
}

type Props = {
  locale:Locale;report:AchievementReport;busy:boolean;records:AchievementRecords|null;selection:AchievementSelection|null;
  count:(value:string)=>string;onRecords:(selection:AchievementSelection,cursor?:string)=>void;onOpenLead:(id:string)=>void;
};
export function AchievementAnalytics({locale,report,busy,records,selection,count,onRecords,onOpenLead}:Props) {
  const t=performanceCopy[locale];
  const recordHeading=useRef<HTMLHeadingElement>(null);
  useEffect(()=>{
    if(records)recordHeading.current?.focus();
  },[records]);
  const dates={ENROLLMENTS:t.enrollmentDate,PAYMENT_CONFIRMATIONS:t.paymentDate,BANK_SETTLEMENTS:t.bankDate,COMPLETED_FOLLOW_UPS:t.completionDate};
  const kpi=(target:AchievementSelection,value:string)=>{
    const contents=<><span>{t[target.metric]}{target.mode&&<> · <bdi>{stateText(target.mode,locale)}</bdi></>}</span><strong>{count(value)}</strong><small>{dates[target.metric]}</small></>;
    return value==='0'
      ? <div key={target.metric} className="achievement-zero" data-achievement-metric={target.metric}>{contents}</div>
      : <button key={target.metric} type="button" className="secondary" disabled={busy} data-achievement-metric={target.metric}
          onClick={()=>onRecords(target)}>{contents}</button>;
  };
  const finance=report.financialByMode.flatMap(mode=>mode.revenue.map(row=>({...row,mode:mode.mode})));
  const timestamp=new Intl.DateTimeFormat(locale,{dateStyle:'medium',timeStyle:'short',timeZone:report.timezone});
  const financialCards=(mode:FinancialCounts)=>financialMetrics.map(metric=>kpi({metric,mode:mode.mode},mode[financialKeys[metric]]));
  const followUpCard=kpi({metric:'COMPLETED_FOLLOW_UPS'},report.completedFollowUps);
  const onlyMode=report.financialByMode.length===1?report.financialByMode[0]:null;
  return <div data-achievement-report>
    {onlyMode
      ? <div className="analytics-metrics achievement-kpis">{financialCards(onlyMode)}{followUpCard}</div>
      : <>
        <div className="analytics-metrics achievement-kpis">{followUpCard}</div>
        {report.financialByMode.map(mode=><section key={mode.mode} className="report-section" aria-label={t.mode+' '+mode.mode}>
          <h3>{t.mode} · <bdi>{stateText(mode.mode,locale)}</bdi></h3>
          <div className="analytics-metrics achievement-kpis">{financialCards(mode)}</div>
        </section>)}
      </>}
    {records&&selection&&<section className="report-section" data-achievement-records>
      <h3 ref={recordHeading} tabIndex={-1}>{t.matching} · {t[selection.metric]}{selection.mode&&<> · <bdi>{stateText(selection.mode,locale)}</bdi></>}{selection.currency&&<> · <bdi>{selection.currency}</bdi></>}</h3>
      <p>{rangeLabel(locale,records.period.from,records.period.to)} · <bdi>{records.timezone}</bdi></p>
      {records.items.length>0?<div className="table-scroll"><table aria-label={t.matching}>
        <thead><tr><th scope="col">{t.lead}</th><th scope="col">{t.event}</th><th scope="col">{t.campaign}</th>
          <th scope="col">{t.branch}</th><th scope="col">{selection.mode?t.amount:t.author}</th></tr></thead>
        <tbody>{records.items.map(row=><tr key={row.id}><td>{row.archived?t.protected:<button type="button" className="link" onClick={()=>onOpenLead(row.lead_id)}>
          {row.contact_name??t.open}</button>}</td><td><time dateTime={row.event_at}>{timestamp.format(new Date(row.event_at))}</time></td>
          <td>{row.campaign_name}</td><td>{row.branch_name}</td><td>{row.amount===null?row.author_name:<bdi>{row.amount} {row.currency}</bdi>}</td>
        </tr>)}</tbody>
      </table></div>:<p>{t.empty}</p>}
      {records.nextCursor&&<button type="button" className="secondary" disabled={busy} onClick={()=>onRecords(selection,records.nextCursor!)}>{t.more}</button>}
    </section>}
    <div className="achievement-visuals">
      <Trend locale={locale} report={report} count={count}/>
      <section className="report-section">
      <h3>{t.amounts}</h3>
      {finance.length?<div className="table-scroll"><table><thead><tr><th scope="col">{t.mode}</th><th scope="col">{t.currency}</th>
        <th scope="col">{t.amount}</th><th scope="col">{t.records}</th></tr></thead>
        <tbody>{finance.map(row=><tr key={row.mode+row.currency}><td><bdi>{stateText(row.mode,locale)}</bdi></td><td><bdi>{row.currency}</bdi></td>
          <td><bdi>{row.amount}</bdi></td><td><button type="button" className="link" disabled={busy}
            aria-label={count(row.payments)+' '+t.records+' · '+row.mode+' · '+row.currency} onClick={()=>onRecords({
            metric:'PAYMENT_CONFIRMATIONS',mode:row.mode,currency:row.currency,
          })}>{count(row.payments)}</button></td></tr>)}</tbody>
      </table></div>:<p>{t.empty}</p>}
      </section>
    </div>
    <details className="workspace-disclosure achievement-definition"><summary>{t.definition}</summary><p>{t.note}</p></details>
  </div>;
}
