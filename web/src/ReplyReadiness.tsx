import { attentionReasonLabel } from './notification-attention.js';
import { reasonKnown, reasonText } from './reason-text.js';

type Locale = 'ar' | 'en' | 'fr';
type Resolver = 'SELF' | 'MANAGER' | 'SUPER_ADMIN' | 'TIME';
export type ReplyReadiness = { takeover: boolean; reason: string | null; resolver: Resolver | null;
  templateReason: string | null; templateResolver: Resolver | null };

const words = {
  ar: { title: 'قبل أن تكتب', takeover: 'استلم المحادثة أولًا ثم أرسل ردك.', after: 'وسيبقى هذا المانع بعد استلامها:',
    permission: 'الانتقال إلى إذن التواصل', template: 'استخدام قالب معتمد',
    SELF: 'يمكنك حل ذلك بنفسك.', MANAGER: 'يحله مدير الفرع. أخبره بهذا السبب.', SUPER_ADMIN: 'يحله المسؤول العام. أخبره بهذا السبب.',
    TIME: 'لا يلزم أي إجراء. يعود الإرسال مع بدء ساعات العمل.' },
  en: { title: 'Before you write', takeover: 'Take over the conversation first, then send your reply.', after: 'This will still stop the reply after that:',
    permission: 'Go to contact permission', template: 'Use an approved template',
    SELF: 'You can resolve this yourself.', MANAGER: 'The branch manager resolves this. Tell them this reason.', SUPER_ADMIN: 'A Super Admin resolves this. Tell them this reason.',
    TIME: 'No action is needed. Sending opens again with the working hours.' },
  fr: { title: 'Avant d’écrire', takeover: 'Prenez d’abord la conversation en charge, puis envoyez votre réponse.', after: 'Ceci bloquera encore la réponse ensuite :',
    permission: 'Aller à l’autorisation de contact', template: 'Utiliser un modèle approuvé',
    SELF: 'Vous pouvez résoudre ce point vous-même.', MANAGER: 'Le responsable de l’agence s’en charge. Indiquez-lui ce motif.', SUPER_ADMIN: 'Un super administrateur s’en charge. Indiquez-lui ce motif.',
    TIME: 'Aucune action n’est nécessaire. L’envoi reprend avec les heures d’ouverture.' },
} as const;

/** Says before writing what would stop the reply and who can remove it. The server still checks every send. */
export function ReplyNotice({ reply, templateMode, locale, onTemplate }: { reply: ReplyReadiness; templateMode: boolean; locale: Locale; onTemplate?: () => void }) {
  const t = words[locale];
  const reason = templateMode ? reply.templateReason : reply.reason;
  // A template would answer the closed window, unless something else stops templates too. Then that is what has to be resolved.
  const deeper = !templateMode && reason === 'TEMPLATE_REQUIRED' ? reply.templateReason : null;
  const resolver = templateMode || deeper ? reply.templateResolver : reply.resolver;
  const wording = (code: string) => reasonKnown(code) ? reasonText(code, locale) : attentionReasonLabel(code, locale);
  if (!reply.takeover && !reason) return null;
  return <div className="reply-notice" role="status" data-reply-notice={reason ?? 'TAKEOVER'} data-resolver={reason ? resolver : 'SELF'}>
    <strong>{t.title}</strong>
    {reply.takeover && <p>{t.takeover}</p>}
    {reason && <>{reply.takeover && <p>{t.after}</p>}
      <p>{wording(reason)}</p>{deeper && <p>{wording(deeper)}</p>}
      <p>{t[resolver ?? 'MANAGER']}</p>
      {resolver === 'SELF' && (reason === 'CONSENT_REQUIRED' || reason === 'DO_NOT_CONTACT') && <button type="button" className="secondary"
        onClick={() => document.querySelector('.contact-permission')?.scrollIntoView({ block: 'center' })}>{t.permission}</button>}
      {reason === 'TEMPLATE_REQUIRED' && !deeper && onTemplate && <button type="button" className="secondary" onClick={onTemplate}>{t.template}</button>}</>}
  </div>;
}
