export type ApprovalAction='CONFIRMED'|'PROCESSING'|'REQUEST_CAPTURE'|'REVIEW';
export function approvalLabel(action:ApprovalAction|null,locale:'en'|'ar'|'fr') {
  const labels={
    ar:{CONFIRMED:'تأكد الدفع بعد الموافقة',PROCESSING:'التحصيل أو التحقق قيد التنفيذ',REQUEST_CAPTURE:'وصلت موافقة العميل. راجع الطلب قبل طلب التحصيل.',REVIEW:'تحتاج الموافقة إلى مراجعة.'},
    en:{CONFIRMED:'Payment confirmed after approval',PROCESSING:'Capture or verification in progress',REQUEST_CAPTURE:'Customer approval received. Review the request before requesting capture.',REVIEW:'Approval requires review.'},
    fr:{CONFIRMED:'Paiement confirmé après approbation',PROCESSING:'Capture ou vérification en cours',REQUEST_CAPTURE:'Approbation reçue. Vérifiez la demande avant de solliciter la capture.',REVIEW:'Approbation à vérifier.'},
  };
  return labels[locale][action??'REVIEW'];
}
