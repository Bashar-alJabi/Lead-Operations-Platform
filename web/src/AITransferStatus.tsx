type Mode='LIVE'|'SYNTHETIC'|'OFF';
export type TransferStatus=Record<'inference'|'summary'|'dispatch',Mode>;
const labels={
  ar:{inference:'تحليل رسائل العميل',summary:'تلخيص المحادثة',dispatch:'إرسال رسائل للعميل',
    LIVE:'نقل حي مصرح به',SYNTHETIC:'محاكاة',OFF:'معطّل',UNKNOWN:'غير معروف'},
  en:{inference:'Customer inference',summary:'Conversation summary',dispatch:'Customer messaging',
    LIVE:'Live transfer authorized',SYNTHETIC:'Simulation',OFF:'Disabled',UNKNOWN:'Unknown'},
  fr:{inference:'Analyse client',summary:'Résumé de la conversation',dispatch:'Envoi au client',
    LIVE:'Transfert réel autorisé',SYNTHETIC:'Simulation',OFF:'Désactivé',UNKNOWN:'Inconnu'},
};
export function AITransferStatus({locale,transfer}:{locale:keyof typeof labels;transfer?:TransferStatus}) {
  const t=labels[locale];
  return <dl data-ai-transfer-status aria-live="polite">
    {(['inference','summary','dispatch'] as const).map(key=><div key={key}>
      <dt>{t[key]}</dt><dd>{t[transfer?.[key]??'UNKNOWN']??t.UNKNOWN}</dd>
    </div>)}
  </dl>;
}
