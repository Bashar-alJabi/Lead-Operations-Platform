type Locale = 'ar' | 'en' | 'fr';

const wording: Record<string, readonly [string, string, string]> = {
  DRAFT:['مسودة','Draft','Brouillon'],
  ACTIVE:['نشطة','Active','Active'],
  INACTIVE:['غير نشطة','Inactive','Inactive'],
  MANUAL_ROUTING:['توزيع يدوي','Manual assignment','Attribution manuelle'],
  ROUND_ROBIN:['بالتناوب','Round robin','À tour de rôle'],
  PERFORMANCE:['حسب الأداء','Performance based','Selon les performances'],
  WEIGHTED:['توزيع مرجّح','Weighted','Pondérée'],
  OPEN:['مفتوح','Open','Ouvert'],
  CLOSED:['مغلق','Closed','Fermé'],
  ARCHIVED:['مؤرشف','Archived','Archivé'],
  MANUAL:['إدخال يدوي','Manual entry','Saisie manuelle'],
  META:['نماذج Meta','Meta forms','Formulaires Meta'],
  GENERIC_SOURCE:['مصدر خارجي','External source','Source externe'],
  IMPORT_CSV:['استيراد CSV','CSV import','Import CSV'],
  IMPORT_EXCEL:['استيراد Excel','Excel import','Import Excel'],
  IMPORT_GOOGLE_SHEETS:['استيراد Google Sheets','Google Sheets import','Import Google Sheets'],
  MESSAGING_INBOUND:['رسالة واردة','Incoming message','Message entrant'],
  AI_ACTIVE:['يتابعها الذكاء الاصطناعي','AI active','IA active'],
  AI_WAITING_FOR_LEAD:['بانتظار العميل','Waiting for the contact','En attente du contact'],
  AI_HANDOFF_REQUIRED:['تحتاج تدخّل الموظف','Staff intervention required','Intervention requise'],
  WAITING_FOR_HUMAN:['بانتظار الموظف','Waiting for staff','En attente de l’agent'],
  HUMAN_ACTIVE:['يتابعها الموظف','Staff active','Suivi par un agent'],
  AI:['الذكاء الاصطناعي','AI','IA'],
  HUMAN:['الموظف','Staff','Agent'],
  NONE:['بلا','None','Aucun'],
  LIVE:['فعلي','Live','Réel'],
  TEST:['اختباري','Test','Test'],
  ALL:['كلا الوضعين','Both modes','Les deux modes'],
  QUEUED:['في قائمة الإرسال','Queued','En file d’attente'],
  SENDING:['جارٍ الإرسال','Sending','En cours d’envoi'],
  ACCEPTED:['قبله المزود','Accepted by provider','Accepté par le fournisseur'],
  SENT:['أُرسلت','Sent','Envoyé'],
  RECEIVED:['واردة','Received','Reçu'],
  DELIVERED:['تم التسليم','Delivered','Distribué'],
  READ:['مقروءة','Read','Lu'],
  FAILED:['تعذّر الإرسال','Failed','Échec'],
  UNKNOWN:['النتيجة غير مؤكدة','Outcome unknown','Résultat incertain'],
  CANCELLED:['ملغاة','Cancelled','Annulé'],
};

export function leadLabel(value: string, locale: Locale): string {
  return wording[value]?.[locale === 'ar' ? 0 : locale === 'en' ? 1 : 2] ?? value.replaceAll('_',' ');
}

export function routingLabel(value:string|undefined,locale:Locale){
  return value?leadLabel(value==='MANUAL'?'MANUAL_ROUTING':value,locale):'—';
}
