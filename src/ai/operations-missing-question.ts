export const missingDataQuestion = {
  key:'LEAD_MISSING_DATA',
  en:'What data is missing for this lead?',
  ar:'ما البيانات الناقصة في هذه الفرصة؟',
  fr:'Quelles données manquent pour ce prospect ?',
} as const;

const questions = [
  /^what (?:data|information|fields) (?:is|are) missing (?:for|from|on) (?:this|the) (?:lead|prospect)$/u,
  /^ما (?:البيانات|المعلومات|الحقول) (?:الناقصة|المفقودة) (?:في|لهذه) (?:هذه )?الفرصة$/u,
  /^quelles? (?:donnees|informations|champs) manquent? (?:pour|dans) (?:ce|le) prospect$/u,
];

export function isOperationsMissingDataQuestion(value:string) {
  const normalized=value.normalize('NFKD').toLowerCase().replace(/[\p{M}\u0640]/gu,'')
    .replace(/\p{P}/gu,' ').replace(/\s+/gu,' ').trim();
  return questions.some(pattern=>pattern.test(normalized));
}
