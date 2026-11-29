import type { FastifyInstance } from 'fastify';
import type { Database } from '../db.js';
import { approvedConversationReadContext } from '../ai/copilot-context.js';
import { readHumanQualificationState } from '../ai/human-qualification.js';
import { copilotSafeReferences } from '../ai/copilot-summary.js';
import { matchPublishedFaqReply } from '../ai/copilot-draft-reply.js';
import type { KnowledgeContent } from '../ai/knowledge.js';
import { HttpError, principalFromRequest, lockCurrentSession } from '../security.js';
import { currentPaymentSession } from '../payments/access.js';

const kinds = ['NEXT_QUESTION', 'FOLLOW_UP', 'SUGGEST_REPLY'] as const;
const languages = ['ar', 'en', 'fr'] as const;
type DraftInput = { kind: typeof kinds[number]; language: typeof languages[number] };

const followUp = {
  ar: { greeting: 'مرحبًا، أتابع معك محادثتنا السابقة.', question: 'هل ترغب في مواصلة الحديث؟' },
  en: { greeting: 'Hello, I’m following up on our previous conversation.', question: 'Would you like to continue the conversation?' },
  fr: { greeting: 'Bonjour, je fais suite à notre conversation précédente.', question: 'Souhaitez-vous poursuivre la conversation ?' },
};

export function registerAICopilotDraftRoutes(app: FastifyInstance, db: Database) {
  app.post<{ Params: { id: string }; Body: DraftInput }>('/api/conversations/:id/copilot-drafts', {
    bodyLimit: 2048,
    config: { rateLimit: { max: 30, timeWindow: '1 minute' } },
    schema: {
      params: { type: 'object', additionalProperties: false, required: ['id'], properties: { id: { type: 'string', format: 'uuid' } } },
      body: { type: 'object', additionalProperties: false, required: ['kind', 'language'],
        properties: { kind: { enum: [...kinds] }, language: { enum: [...languages] } } },
    },
  }, async (request, reply) => {
    const actor = await principalFromRequest(request, db);
    const { kind, language } = request.body;
    reply.header('Cache-Control', 'private, no-store');
    return db.begin(async tx => {
      const session = await currentPaymentSession(tx, actor, request);
      if (!session) throw new HttpError(403, 'AI_COPILOT_ACCESS_REVOKED');
      const { b, c, lead, cv } = await approvedConversationReadContext(tx, actor, request.params.id, session);
      if (!b.active || lead.lifecycle !== 'OPEN') throw new HttpError(409, 'AI_COPILOT_DRAFT_NOT_AVAILABLE');
      if (cv.controller_type !== 'HUMAN' || cv.state !== 'HUMAN_ACTIVE' || cv.controller_user_id !== actor.id) {
        throw new HttpError(409, 'AI_COPILOT_DRAFT_CONTROLLER_REQUIRED');
      }

      if (kind === 'SUGGEST_REPLY') {
        const [publication] = await tx<{ version: number; content: KnowledgeContent }[]>`
          SELECT version, content FROM ai_knowledge_publication WHERE campaign_id=${c.id} ORDER BY version DESC LIMIT 1 FOR SHARE`;
        const [message] = await tx<{ id: string; body: string; message_kind: string }[]>`
          SELECT id, body, message_kind FROM conversation_message WHERE conversation_id=${cv.id}
            AND direction='INBOUND' AND author_type='CUSTOMER' AND received_at IS NOT NULL
          ORDER BY received_at DESC,created_at DESC,id DESC LIMIT 1`;
        const draft = publication && message?.message_kind === 'TEXT' ? matchPublishedFaqReply(message.body, publication.content) : null;
        if (!await lockCurrentSession(tx, actor, request)) throw new HttpError(403, 'AI_COPILOT_ACCESS_REVOKED');
        const knowledgeVersion = draft ? publication!.version : null;
        const sourceMessageId = draft ? message!.id : null;
        const faqPosition = draft?.faqPosition ?? null;
        await tx`INSERT INTO audit_log(organization_id,branch_id,actor_user_id,action,target_type,target_id,detail)
          VALUES(${actor.organizationId},${b.id},${actor.id},'AI_COPILOT_DRAFT_PREPARED','CONVERSATION',${cv.id},
            ${tx.json({ kind, leadId: lead.id, campaignId: c.id, knowledgeVersion, sourceMessageId, faqPosition })})`;
        return { kind, text: draft?.text ?? null, knowledgeVersion, sourceMessageId, faqPosition };
      }

      const qualification = await readHumanQualificationState(tx, actor, { id: lead.id, campaign_id: c.id }, true);
      // Read only the candidate prompts visible to this employee. A hidden answer or an overall completion flag
      // must not change the result. The employee should be able to record the requested answer themselves.
      const unanswered = qualification.questions.filter(question => question.editable && question.value === null
        && copilotSafeReferences([{ id: question.id, text: question.prompt }]).length > 0);
      const next = unanswered.find(question => question.required) ?? unanswered[0];
      const wording = followUp[language];
      const text = kind === 'FOLLOW_UP' ? `${wording.greeting} ${next?.prompt ?? wording.question}` : next?.prompt ?? null;
      if (!await lockCurrentSession(tx, actor, request)) throw new HttpError(403, 'AI_COPILOT_ACCESS_REVOKED');
      await tx`INSERT INTO audit_log(organization_id,branch_id,actor_user_id,action,target_type,target_id,detail)
        VALUES(${actor.organizationId},${b.id},${actor.id},'AI_COPILOT_DRAFT_PREPARED','CONVERSATION',${cv.id},
          ${tx.json({ kind, language, leadId: lead.id, campaignId: c.id, questionId: next?.id ?? null,
            qualificationVersion: next ? qualification.version : null })})`;
      return { kind, text, questionId: next?.id ?? null, qualificationVersion: next ? qualification.version : null };
    });
  });
}
