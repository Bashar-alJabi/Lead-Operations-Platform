export type EnrollmentConfirmation = {
  source: 'SIGNED_PROVIDER_EVENT' | 'INDEPENDENT_PROVIDER_READ' | 'AUTHORIZED_MANUAL' | 'TRUSTED_FEED';
  reference: string;
  verifiedAt: string;
};

const labels = {
  ar: { heading: 'دليل تأكيد التسجيل', SIGNED_PROVIDER_EVENT: 'حدث موقّع من مزوّد الدفع',
    INDEPENDENT_PROVIDER_READ: 'قراءة مستقلة من مزوّد الدفع', AUTHORIZED_MANUAL: 'تسوية مصرفية راجعها مسؤول مخوّل',
    TRUSTED_FEED: 'تسوية من مصدر مصرفي موثوق' },
  fr: { heading: 'Preuve de confirmation de l’inscription', SIGNED_PROVIDER_EVENT: 'Événement signé du prestataire',
    INDEPENDENT_PROVIDER_READ: 'Vérification indépendante auprès du prestataire', AUTHORIZED_MANUAL: 'Rapprochement bancaire vérifié par un responsable',
    TRUSTED_FEED: 'Règlement issu d’une source bancaire de confiance' },
  en: { heading: 'Enrollment confirmation evidence', SIGNED_PROVIDER_EVENT: 'Signed payment provider event',
    INDEPENDENT_PROVIDER_READ: 'Independent payment provider verification', AUTHORIZED_MANUAL: 'Bank settlement verified by authorized staff',
    TRUSTED_FEED: 'Settlement from a trusted banking source' },
} as const;

export function EnrollmentEvidence({ confirmation, locale }: { confirmation: EnrollmentConfirmation; locale: keyof typeof labels }) {
  const t = labels[locale];
  return <p data-enrollment-evidence>{t.heading} · {t[confirmation.source]} · <bdi>{confirmation.reference}</bdi> ·{' '}
    <time dateTime={confirmation.verifiedAt}>{new Date(confirmation.verifiedAt).toLocaleString(locale)}</time></p>;
}
