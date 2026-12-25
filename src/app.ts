import {registerLeadImportRoutes} from './routes/lead-imports.js';
import {registerOperationalEmailRoutes,type OperationalEmailAdapters} from './email-connections.js';
import {registerNotificationEmailRoutes} from './routes/notification-email.js';
import {registerEmailOutboxRoutes} from './notification-email-outbox.js';
import {registerGoogleConnectionRoutes} from './routes/google-connections.js';
import {registerGooglePickerSettingsRoutes} from './routes/google-picker-settings.js';
import {registerGooglePickerRoutes} from './routes/google-picker.js';
import {registerGoogleResourceAccessRoutes} from './routes/google-resource-access.js';
import {registerGoogleCaptureRoutes} from './routes/google-capture.js';
import {registerGoogleExportRoutes} from './routes/google-exports.js';
import type {GoogleSheetsAdapter} from './google/sheets.js';
import {registerLeadExportRoutes} from './routes/lead-exports.js';
import {registerBulkFollowUpRoutes} from './routes/bulk-follow-ups.js';
import {registerAnalyticsRoutes} from './routes/analytics.js';
import {registerDashboardRoutes} from './routes/dashboard.js';
import {registerAIOperationsFactsRoutes} from './routes/ai-operations-facts.js';
import {registerBulkFieldRoutes} from './routes/bulk-fields.js';
import Fastify, { type FastifyInstance,type FastifyRequest } from 'fastify';
import type { FastifyLoggerStreamDestination } from 'fastify/types/logger.js';
import cookie from '@fastify/cookie';
import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import type { Database } from './db.js';
import { HttpError } from './security.js';
import { sessionCookie } from './config.js';
import { requestLimitKey, trustedProxy } from './client-address.js';
import { registerAuthRoutes } from './routes/auth.js';
import { registerOperationsRoutes } from './routes/operations.js';
import { registerIdentityEmailRoutes } from './routes/identity-email.js';
import { registerContactRoutes } from './routes/contacts.js';
import { registerFieldRoutes } from './routes/fields.js';
import { registerLeadWorkflowRoutes } from './routes/lead-workflow.js';
import { registerAuditRoutes } from './routes/audit.js';
import { registerLeadIntakeOriginRoutes } from './routes/lead-intake-origin.js';
import {registerAIInitialMessageRoutes} from './routes/ai-initial-message.js';
import { registerLeadViewRoutes } from './routes/lead-views.js';
import { registerMessagingSetupRoutes } from './routes/messaging-setup.js';
import {registerIntegrationCatalogRoutes} from './routes/integration-catalog.js';
import { registerMessagingTestSendRoutes } from './routes/messaging-test-send.js';
import { registerMetaMessagingWebhookRoutes } from './routes/meta-messaging-webhook.js';
import { registerMessagingInboundReviewRoutes } from './routes/messaging-inbound-review.js';
import { registerMessagingAttachmentRoutes } from './routes/messaging-attachments.js';
import type { MediaStorage } from './media/storage.js';
import type { MediaScanner } from './media/scanner.js';
import { registerMessagingTemplateRoutes } from './routes/messaging-templates.js';
import { registerMessagingTemplateSampleRoutes } from './routes/messaging-template-samples.js';
import { registerCampaignTemplateRoutes } from './routes/campaign-templates.js';
import { registerSenderBindingRoutes } from './routes/sender-bindings.js';
import { registerConversationRoutes } from './routes/conversations.js';
import { registerMessagingConsentRoutes } from './routes/messaging-consent.js';
import { registerMessagingPolicyRoutes } from './routes/messaging-policy.js';
import { registerConversationMessageRoutes } from './routes/conversation-messages.js';
import { registerMessageDeliveryRoutes } from './routes/message-delivery.js';
import { smtpEmailAdapter, type IdentityEmailAdapter } from './identity-email.js';
import { requireIsolatedSmtpTestAdapter } from './smtp-destination.js';
import type { MessagingProviderAdapter, MessagingSendAdapter } from './messaging/providers.js';
import type { MessagingTemplateAdapter } from './messaging/templates-provider.js';
import { registerMetaSourceRoutes } from './routes/meta-sources.js';
import { registerGenericSourceRoutes } from './routes/generic-sources.js';
import { registerSourceBindingRoutes } from './routes/source-bindings.js';
import { registerSourceMappingRoutes } from './routes/source-mapping.js';
import type { LeadSourceCatalogAdapter } from './sources/meta-provider.js';
import { registerMetaSourceWebhookRoutes } from './routes/meta-source-webhook.js';
import type { LeadSourceSubscriptionAdapter } from './sources/meta-subscription.js';
import { safeErrorDiagnostics, SafeRequestLogController } from './safe-logging.js';
import { registerSourceReviewRoutes } from './routes/source-review.js';
import { registerSourceHistoryRoutes } from './routes/source-history.js';
import { registerPaymentConnectionRoutes } from './routes/payment-connections.js';
import { registerPaymentMethodRoutes } from './routes/payment-methods.js';
import { registerPaymentWebhookRoutes } from './routes/payment-webhooks.js';
import { registerPaymentNotificationRoutes } from './routes/payment-notifications.js';
import type { PaymentAdapterRegistry } from './payments/providers.js';
import { registerPaymentLinkRoutes } from './routes/payment-links.js';
import { registerBankOversightRoutes } from './routes/bank-oversight.js';
import { registerBankTransferRoutes } from './routes/bank-transfers.js';
import { registerAIConnectionRoutes } from './routes/ai-connections.js';
import type { AIAdapterRegistry } from './ai/providers.js';
import { registerAIKnowledgeRoutes } from './routes/ai-knowledge.js';
import { registerAIKnowledgeAssetRoutes } from './routes/ai-knowledge-assets.js';
import { registerAIQualificationRoutes } from './routes/ai-qualification.js';
import { registerLeadQualificationRoutes } from './routes/lead-qualification.js';
import { registerAIFollowupPolicyRoutes } from './routes/ai-followup-policy.js';
import { registerAIBehaviorPolicyRoutes } from './routes/ai-behavior-policy.js';
import { registerAIOperationalConfigRoutes } from './routes/ai-operational-config.js';
import { registerAISharedUseRoutes } from './routes/ai-shared-use.js';
import { registerAISimulationRoutes } from './routes/ai-simulation.js';
import { registerAICopilotContextRoutes } from './routes/ai-copilot-context.js';
import { registerAICopilotRoutes } from './routes/ai-copilot.js';
import { registerAICopilotRewriteRoutes } from './routes/ai-copilot-rewrite.js';
import { registerAICopilotKnowledgeRoutes } from './routes/ai-copilot-knowledge.js';
import { registerAICopilotDraftRoutes } from './routes/ai-copilot-drafts.js';
import { registerAICustomerHistoryRoutes } from './routes/ai-customer-history.js';
import { registerWorkingHoursRoutes } from './routes/working-hours.js';
import { registerNotificationRoutes } from './routes/notifications.js';
import { registerOperationalNotificationRoutes } from './operational-notifications.js';
import { registerStaffMessagingDestinationRoutes } from './routes/staff-messaging-destination.js';
import { registerNotificationEmailDestinationRoutes } from './routes/notification-email-destination.js';
import type { DestinationVerificationTransport } from './notification-destination-verification.js';
import { registerStaffMessagingConfigurationRoutes } from './routes/staff-messaging-configuration.js';
import { registerStaffMessagingOutboxRoutes } from './staff-messaging-outbox.js';
import { registerLeadAttentionRoutes } from './lead-attention-notifications.js';
import {registerAutomationRoutes} from './routes/automations.js';
import {registerConversationNotificationRoutes} from './routes/conversation-notifications.js';
import {registerFollowUpNotificationRoutes} from './routes/follow-up-notifications.js';
import { registerNotificationTemplateRoutes } from './routes/notification-templates.js';
import { registerAIHandoffClockRoutes } from './routes/ai-handoff-clock.js';
import { registerHandoffSLARoutes } from './routes/handoff-sla.js';
import { registerAIActionJobRoutes } from './routes/ai-action-jobs.js';
import { registerAIToolPolicyRoutes } from './routes/ai-tool-policy.js';
import { assertAIReadTestTransport,assertAITestTransport } from './ai/read-transport.js';
import type { AIInferenceRegistry } from './ai/inference-provider.js';
import { configuredAIRuntime } from './ai/runtime-authorization.js';
import { registerAIRuntimeRoutes } from './routes/ai-runtime.js';

export async function buildApp(db: Database, options: { logger?: boolean; logStream?: FastifyLoggerStreamDestination; emailAdapter?: IdentityEmailAdapter;
  operationalEmailAdapters?:OperationalEmailAdapters;
  destinationVerificationTransport?:DestinationVerificationTransport;
  messagingAdapter?: MessagingProviderAdapter; messagingTemplateAdapter?: MessagingTemplateAdapter;
  messagingSendAdapter?: MessagingSendAdapter;
  leadSourceCatalogAdapter?: LeadSourceCatalogAdapter;
  leadSourceSubscriptionAdapter?: LeadSourceSubscriptionAdapter;
  paymentConnectionAdapters?:PaymentAdapterRegistry;
  aiConnectionAdapters?:AIAdapterRegistry;
  googleSheetsAdapter?:GoogleSheetsAdapter;
  aiReadTestAdapters?:AIInferenceRegistry;
  aiManagedSyntheticAdapters?:AIInferenceRegistry;
  mediaStorage?: MediaStorage;
  mediaScanner?: MediaScanner;
  globalRateLimitMax?: number;
  /** Same meaning as TRUSTED_PROXY. */
  trustedProxy?: string;
  rateLimitKeyGenerator?:(request:FastifyRequest)=>string } = {}): Promise<FastifyInstance> {
  const app = Fastify({ logger: options.logger === false ? false : { stream: options.logStream,
    serializers: {
      req: (request) => ({ method: request.method, route: request.routeOptions?.url }),
      err: (error) => ({ ...safeErrorDiagnostics(error), type: 'Error', message: 'Details omitted', stack: '' }),
    } },
    logController: new SafeRequestLogController(), bodyLimit: 1024 * 1024, trustProxy: trustedProxy(options.trustedProxy),
    ajv: { customOptions: { removeAdditional: false } },
  });
  app.addHook('onSend',async(request,reply,payload)=>{
    // Retain explicit no-store contracts (including provider callbacks).
    const policy=String(reply.getHeader('Cache-Control')??'');
    if(request.url.startsWith('/api/')&&!/(^|,)\s*no-store\s*(,|$)/i.test(policy)){
      reply.header('Cache-Control','private, no-store');
    }
    return payload;
  });
  await app.register(cookie);
  await app.register(helmet);
  await app.register(rateLimit, { max: options.globalRateLimitMax ?? 120, timeWindow: '1 minute',
    keyGenerator: options.rateLimitKeyGenerator ?? requestLimitKey });

  app.addHook('onRequest', async (request) => {
    if (['GET', 'HEAD', 'OPTIONS'].includes(request.method)) return;
    const origin = request.headers.origin;
    const allowed = process.env.APP_ORIGIN;
    if ((origin || request.cookies[sessionCookie]) && (!allowed || origin !== allowed)) throw new HttpError(403, 'ORIGIN_DENIED');
  });

  app.setErrorHandler((error, request, reply) => {
    if (error instanceof HttpError) {
      if (error.retryAfter) reply.header('Retry-After', String(error.retryAfter));
      reply.code(error.statusCode).send({ error: error.code, message: error.message });
      return;
    }
    if (error instanceof Error && 'statusCode' in error && error.statusCode === 429) {
      reply.code(429).send({ error: 'RATE_LIMITED' });
      return;
    }
    if (error instanceof Error && 'statusCode' in error && error.statusCode === 413) {
      reply.code(413).send({ error: 'REQUEST_TOO_LARGE' }); return;
    }
    if (error instanceof Error && 'statusCode' in error && error.statusCode === 415) {
      reply.code(415).send({ error: 'UNSUPPORTED_MEDIA_TYPE' }); return;
    }
    if (error instanceof Error && ('validation' in error || ('statusCode' in error && error.statusCode === 400))) {
      reply.code(400).send({ error: 'INVALID_REQUEST' });
      return;
    }
    // Text the database cannot store, such as a NUL character. The request is at fault, not the service.
    if (error instanceof Error && 'code' in error && ['22P05','22021'].includes(String(error.code))) {
      request.log.warn({ code: String(error.code), route: request.routeOptions.url }, 'request text not storable');
      reply.code(400).send({ error: 'INVALID_REQUEST' });
      return;
    }
    // The database stopped work that took too long, or did not get a row another person was changing. Nothing was saved.
    const interrupted = error instanceof Error && 'code' in error ? { 57014: 'TIME_LIMIT_REACHED', '55P03': 'TEMPORARILY_BUSY' }[String(error.code)] : undefined;
    if (interrupted) {
      request.log.warn({ ...safeErrorDiagnostics(error), route: request.routeOptions.url, statusCode: 503 }, 'request interrupted');
      reply.code(503).send({ error: interrupted });
      return;
    }
    request.log.error({ ...safeErrorDiagnostics(error), route: request.routeOptions.url, statusCode: 500 }, 'request failed');
    reply.header('X-Request-Id', request.id).code(500).send({ error: 'INTERNAL_ERROR' });
  });

  app.get('/health/live', async () => ({ status: 'ok' }));
  app.get('/health/ready', async () => {
    await db`SELECT 1`;
    return { status: 'ok' };
  });
  registerAuthRoutes(app, db, options.mediaScanner);
  registerOperationsRoutes(app, db);
  registerLeadImportRoutes(app,db,options.mediaStorage);
  registerWorkingHoursRoutes(app, db);
  registerNotificationRoutes(app, db);
  registerOperationalNotificationRoutes(app, db);
  registerStaffMessagingDestinationRoutes(app, db, options.destinationVerificationTransport);
  registerNotificationEmailDestinationRoutes(app,db,options.destinationVerificationTransport);
  registerStaffMessagingConfigurationRoutes(app, db);
  registerStaffMessagingOutboxRoutes(app, db);
  registerLeadAttentionRoutes(app, db);
  registerConversationNotificationRoutes(app, db);
  registerFollowUpNotificationRoutes(app, db);
  registerNotificationTemplateRoutes(app, db);
  registerNotificationEmailRoutes(app,db);
  registerEmailOutboxRoutes(app,db);
  registerAIHandoffClockRoutes(app, db);
  registerHandoffSLARoutes(app, db);
  registerAIActionJobRoutes(app, db);
  registerContactRoutes(app, db);
  registerFieldRoutes(app, db);
  registerLeadWorkflowRoutes(app, db);
  registerAuditRoutes(app, db);
  registerLeadIntakeOriginRoutes(app, db);
  registerAIInitialMessageRoutes(app,db);
  registerLeadViewRoutes(app, db);
  registerMessagingSetupRoutes(app, db, options.messagingAdapter);
  registerIntegrationCatalogRoutes(app,db);
  registerMessagingTestSendRoutes(app, db, options.messagingSendAdapter);
  registerMetaMessagingWebhookRoutes(app, db);
  registerMessagingInboundReviewRoutes(app, db);
  registerMessagingAttachmentRoutes(app, db, options.mediaStorage, options.mediaScanner);
  registerMessagingTemplateRoutes(app, db, options.messagingTemplateAdapter);
  registerMessagingTemplateSampleRoutes(app, db, options.mediaStorage, options.mediaScanner);
  registerCampaignTemplateRoutes(app, db);
  registerSenderBindingRoutes(app, db);
  registerConversationRoutes(app, db);
  registerMessagingConsentRoutes(app, db);
  registerMessagingPolicyRoutes(app, db);
  registerConversationMessageRoutes(app, db);
  registerMessageDeliveryRoutes(app, db);
  if (options.emailAdapter || options.operationalEmailAdapters) await requireIsolatedSmtpTestAdapter(db);
  registerIdentityEmailRoutes(app, db, options.emailAdapter ?? smtpEmailAdapter);
  registerOperationalEmailRoutes(app,db,options.operationalEmailAdapters);
  registerMetaSourceRoutes(app,db,options.leadSourceCatalogAdapter);
  registerGenericSourceRoutes(app,db);
  registerSourceBindingRoutes(app,db);
  registerSourceMappingRoutes(app,db);
  registerMetaSourceWebhookRoutes(app,db,options.leadSourceSubscriptionAdapter);
  registerSourceReviewRoutes(app,db);
  registerSourceHistoryRoutes(app,db);
  registerPaymentConnectionRoutes(app,db,options.paymentConnectionAdapters);
  registerPaymentMethodRoutes(app,db);
  registerPaymentWebhookRoutes(app,db,options.paymentConnectionAdapters);
  registerPaymentNotificationRoutes(app,db);
  registerPaymentLinkRoutes(app,db);
  registerBankTransferRoutes(app,db);
  registerBankOversightRoutes(app,db);
  registerAIKnowledgeRoutes(app,db);
  registerAIKnowledgeAssetRoutes(app,db,options.mediaStorage);
  registerAIQualificationRoutes(app,db);
  registerLeadQualificationRoutes(app,db);
  registerAIFollowupPolicyRoutes(app,db);
  registerAIBehaviorPolicyRoutes(app,db);
  registerAISharedUseRoutes(app,db);
  const aiReadTestTransport=await assertAIReadTestTransport(db,options.aiReadTestAdapters);
  const aiRuntime=await configuredAIRuntime(db,options.aiManagedSyntheticAdapters);
  const aiCatalogTestTransport=await assertAITestTransport(db,!!options.aiConnectionAdapters);
  registerAIConnectionRoutes(app,db,options.aiConnectionAdapters,aiCatalogTestTransport||aiRuntime?.mode==='LIVE');
  registerAIOperationalConfigRoutes(app,db,aiRuntime);
  registerAIRuntimeRoutes(app,db,aiRuntime);
  registerAISimulationRoutes(app,db,aiReadTestTransport,aiRuntime);
  registerAICopilotContextRoutes(app,db,aiReadTestTransport,aiRuntime);
  registerAICopilotRoutes(app,db,aiReadTestTransport,aiRuntime);
  registerAICopilotRewriteRoutes(app,db,aiReadTestTransport?options.aiReadTestAdapters:undefined,aiRuntime);
  registerAICopilotKnowledgeRoutes(app,db,options.mediaStorage);
  registerAICopilotDraftRoutes(app,db);
  registerAICustomerHistoryRoutes(app,db,aiRuntime);
  registerAIToolPolicyRoutes(app,db);
  registerAutomationRoutes(app,db);
  registerAnalyticsRoutes(app,db);
  registerDashboardRoutes(app,db);
  registerAIOperationsFactsRoutes(app,db,aiReadTestTransport?options.aiReadTestAdapters:undefined,aiRuntime);
  registerBulkFieldRoutes(app,db);
  registerBulkFollowUpRoutes(app,db);
  registerLeadExportRoutes(app,db);
  registerGoogleConnectionRoutes(app,db,options.googleSheetsAdapter);
  registerGooglePickerSettingsRoutes(app,db);
  registerGooglePickerRoutes(app,db,options.googleSheetsAdapter);
  registerGoogleResourceAccessRoutes(app,db);
  registerGoogleCaptureRoutes(app,db);
  registerGoogleExportRoutes(app,db);
  return app;
}
