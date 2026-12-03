import { useState } from 'react';
import { LeadPaymentRequests } from './LeadPaymentRequests';
import { LeadConversations } from './LeadConversations';
import { LeadBankTransfers } from './BankTransfers';
import {Icon} from './WorkspaceIcons';

// Mounted per Lead: a selected link cannot become another Lead's message context.
export function LeadCustomerOperations({ leadId,lifecycle,role,actorId,locale,api,onConversationClosed }: {
  leadId:string;lifecycle:string;role:'SUPER_ADMIN'|'MANAGER'|'AGENT';actorId:string;locale:'ar'|'en'|'fr';
  api:<T>(path:string,options?:RequestInit)=>Promise<T>;onConversationClosed:()=>void;
}) {
  const [paymentIntentId,setPaymentIntentId]=useState<string|null>(null);
  const t={
    ar:{jump:'عمليات العميل',conversation:'المحادثة والمساعد',payments:'الدفع والتسجيل'},
    en:{jump:'Customer operations',conversation:'Conversation and Copilot',payments:'Payments and enrollment'},
    fr:{jump:'Opérations client',conversation:'Conversation et copilote',payments:'Paiements et inscription'},
  }[locale];
  const conversationAnchor='lead-conversation-'+leadId;
  const paymentAnchor='lead-payment-'+leadId;
  return <>
    <nav className="section-links" aria-label={t.jump}>
      <a href={'#'+conversationAnchor}><Icon name="chat"/>{t.conversation}</a>
      <a href={'#'+paymentAnchor}><Icon name="money"/>{t.payments}</a>
    </nav>
    <div id={conversationAnchor} className="section-target" tabIndex={-1}>
      <LeadConversations leadId={leadId} lifecycle={lifecycle} role={role} actorId={actorId} locale={locale} api={api}
      paymentIntentId={paymentIntentId} onClearPayment={()=>setPaymentIntentId(null)} onClosed={onConversationClosed} />
    </div>
    <section className="panel section-target" id={paymentAnchor} tabIndex={-1}>
      <h3>{t.payments}</h3>
      <LeadBankTransfers key={leadId} leadId={leadId} role={role} locale={locale} api={api} />
      <LeadPaymentRequests leadId={leadId} locale={locale} api={api} onPrepareMessage={setPaymentIntentId} />
    </section>
  </>;
}
