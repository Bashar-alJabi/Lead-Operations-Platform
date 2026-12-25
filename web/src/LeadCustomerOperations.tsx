import { Fragment, useCallback, useState } from 'react';
import { LeadPaymentRequests } from './LeadPaymentRequests';
import { LeadConversations } from './LeadConversations';
import { LeadBankTransfers } from './BankTransfers';
import { WorkspaceTabs } from './WorkspaceTabs.js';
import type { IconName } from './WorkspaceIcons.js';
import { LeadFinancialSummary } from './LeadFinancialSummary.js';

// Mounted per Lead: a selected link cannot become another Lead's message context.
export type LeadDetailTab = 'overview'|'conversation'|'followups'|'qualification'|'payment'|'activity';

export function LeadCustomerOperations({ leadId,lifecycle,role,actorId,locale,api,onConversationClosed,onConversationSeen,tab,onTab,sections,initialConversationId }: {
  leadId:string;lifecycle:string;role:'SUPER_ADMIN'|'MANAGER'|'AGENT';actorId:string;locale:'ar'|'en'|'fr';
  api:<T>(path:string,options?:RequestInit)=>Promise<T>;onConversationClosed:()=>void;onConversationSeen:()=>void;
  tab:LeadDetailTab;onTab:(value:LeadDetailTab)=>void;
  initialConversationId?:string;
  sections:(value:LeadDetailTab)=>React.ReactNode;
}) {
  const [financialRevision,setFinancialRevision]=useState(0);
  const onFinancialRead=useCallback((allowed:boolean)=>setFinancialRevision(n=>allowed?n+1:0),[]);
  const [paymentIntentId,setPaymentIntentId]=useState<string|null>(null);
  const t={
    ar:{jump:'أقسام العميل المحتمل',overview:'نظرة عامة',conversation:'المحادثات',followups:'المتابعات',qualification:'التأهيل',payment:'الدفع والتسجيل',activity:'سجل النشاط'},
    en:{jump:'Lead sections',overview:'Overview',conversation:'Conversations',followups:'Follow-ups',qualification:'Qualification',payment:'Payments and enrollment',activity:'Activity'},
    fr:{jump:'Sections du prospect',overview:'Vue d’ensemble',conversation:'Conversations',followups:'Suivis',qualification:'Qualification',payment:'Paiements et inscription',activity:'Activité'},
  }[locale];
  const definition:readonly [LeadDetailTab,IconName][]=[
    ['overview','leads'],['conversation','chat'],['followups','clock'],['qualification','field'],['payment','money'],['activity','table'],
  ];
  return <WorkspaceTabs label={t.jump} selected={tab} onSelect={onTab}
    items={definition.map(([id,icon])=>({id,icon,label:t[id]}))}>
    {item=>item==='conversation'?<LeadConversations leadId={leadId} lifecycle={lifecycle} role={role} active={tab==='conversation'} initialConversationId={initialConversationId}
      actorId={actorId} locale={locale} api={api} paymentIntentId={paymentIntentId}
      onClearPayment={()=>setPaymentIntentId(null)} onClosed={onConversationClosed} onSeen={onConversationSeen}/>
      :item==='payment'?<Fragment>
        <LeadFinancialSummary leadId={leadId} locale={locale} api={api} active={tab==='payment'} onRead={onFinancialRead}/>
        {sections(item)}
        {financialRevision>0 && <section className="panel"><h3>{t.payment}</h3>
          <LeadBankTransfers revision={financialRevision} active={tab==='payment'} key={leadId} leadId={leadId} role={role} locale={locale} api={api}/>
          <LeadPaymentRequests revision={financialRevision} active={tab==='payment'} leadId={leadId} locale={locale} api={api}
            onPrepareMessage={id=>{setPaymentIntentId(id);onTab('conversation');}}/>
        </section>}
      </Fragment>:sections(item)}
  </WorkspaceTabs>;
}
