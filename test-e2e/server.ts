import {processOneImportFile} from '../src/imports/service.js';
import {processOneImportReview} from '../src/imports/review.js';
import {processOneImportIntake} from '../src/imports/intake.js';
import {processOneExport} from '../src/exports/service.js';
import {processOneGoogleExportPreparation} from '../src/google/export-preparation.js';
import {processOneGoogleExportDelivery} from '../src/google/export-delivery-worker.js';
import {processOneEmailPublication} from '../src/notification-email-outbox.js';
import {processOneNotificationEmail} from '../src/notification-email-dispatch.js';
import {processOneLeadAttentionNotification} from '../src/lead-attention-notifications.js';
import {processOneOperationalNotification} from '../src/operational-notifications.js';
import {processOneStaffMessagingPublication} from '../src/staff-messaging-outbox.js';
import {processOneStaffMessagingDispatch} from '../src/staff-messaging-dispatch.js';
import {processOneIdentityEmailJob,type IdentityEmailAdapter} from '../src/identity-email.js';
import {processOneAutomationMatch,processOneAutomationExecution} from '../src/automation.js';
// Test-only HTTP entrypoint. Never imported by the production server or workers.
import { randomBytes,createHmac } from 'node:crypto';
import { readFile, mkdir, writeFile, mkdtemp, rm } from 'node:fs/promises';
import { resolve } from 'node:path';
import { buildApp } from '../src/app.js';
import { createDatabase } from '../src/db.js';
import { sealSecret,openOpaque } from '../src/credentials.js';
import { passwordHash, safeTokenEqual, HttpError } from '../src/security.js';
import { processOneMessagingJob } from '../src/messaging/send-worker.js';
import { ProviderSendError,metaWhatsAppSendAdapter } from '../src/messaging/providers.js';
import { requireLocalE2ETarget } from './guard.js';
import { metaMediaCapabilities } from '../src/media/meta-outbound.js';
import { localMediaStorage } from '../src/media/storage.js';
import type { ProviderTemplate } from '../src/messaging/templates-provider.js';
import { renderTemplateUrl } from '../src/messaging/approved-template.js';
import { processOneInboundEvent } from '../src/messaging/inbound-events.js';
import { processOneAIHumanHandoff } from '../src/ai/customer-handoff.js';
import { processOneHandoffSLATimer } from '../src/ai/handoff-sla.js';
import {processOneFollowUpNotification} from '../src/follow-up-notifications.js';
import {processOneConversationAttentionNotification} from '../src/conversation-attention-notifications.js';
import { processOneAIHandoffSummary } from '../src/ai/handoff-summary.js';
import { processOneTemplateSample } from '../src/media/template-sample-worker.js';
import { processOneSourceEvaluation } from '../src/sources/evaluation.js';
import { processOneSourceIntake } from '../src/sources/intake.js';
import { MediaError } from '../src/media/validation.js';
import { SourceProviderError } from '../src/sources/meta-provider.js';
import { processOneSourceRetrieval } from '../src/sources/retrieval-worker.js';
import { processOneHistoricalPreview,processOneHistoricalImport } from '../src/sources/historical.js';
import { PaymentProviderError } from '../src/payments/providers.js';
import { almaConnectionAdapter } from '../src/payments/alma-connection.js';
import { processOnePaymentDispatch } from '../src/payments/dispatch-worker.js';
import { processOnePaymentReceipt } from '../src/payments/confirmation-worker.js';
import { processOneBankSettlement } from '../src/payments/bank-worker.js';
import { processOneKnowledgeAsset } from '../src/ai/knowledge-asset-worker.js';
import { processOneAISimulation,processOneAICopilotSummary } from '../src/ai/simulation-worker.js';
import { aiInferenceAdapters } from '../src/ai/inference-provider.js';
import { aiConnectionAdapters } from '../src/ai/providers.js';
import { configuredAIRuntime } from '../src/ai/runtime-authorization.js';
import { processOneAICustomerProposal } from '../src/ai/customer-worker.js';
import { processOneAIQualificationAction } from '../src/ai/customer-qualification.js';
import { processOneAICustomerSend } from '../src/ai/customer-send.js';
import {processOneAIInitialContact} from '../src/ai/initial-contact.js';
import {processOneAIFollowupSchedule,processOneAIFollowupFinalization} from '../src/ai/followup-schedule.js';
import {processOneAIFollowupSend} from '../src/ai/followup-send.js';
import {processOneGoogleCapture} from '../src/google/capture.js';
import { stripeCurrencyPrecision,PaymentCheckoutError,type CheckoutSnapshot,type PaymentCheckoutAdapter } from '../src/payments/checkout-provider.js';
import { paypalPaymentEvents } from '../src/payments/webhook-profile.js';
import { testPayPalCertificate,testPayPalCertUrl } from '../test/paypal-test-support.js';
import { syntheticPayPalFinancialTransport } from '../test/paypal-financial-fixture.js';
import { paymentCheckoutAdapters } from '../src/payments/checkout-provider.js';
import { processOnePaymentCapture } from '../src/payments/capture-worker.js';
import { processOneIndependentPaymentRead } from '../src/payments/independent-read-worker.js';

const connectionUrl = requireLocalE2ETarget(process.env.TEST_DATABASE_URL,process.env.E2E_RESET_TEST_DATABASE,process.env.NODE_ENV);
// The browser exercises the production RSA verifier; only its fixed certificate HTTP response is mocked.
const paypalTransport=syntheticPayPalFinancialTransport();
const almaPayments=new Map<string,{ intentId:string;merchant:string;amount:number;plan:{ installments_count:number;deferred_months:number;deferred_days:number };captured:boolean }>();
let almaLoseResponse=false;let almaReadFailure=false;let almaWrites=0;
const acceptanceMessaging={wabaId:'59418207016',senderId:'15550008047',accessToken:'test-acceptance-token',
  appSecret:'test-acceptance-e2e-secret',verifyToken:'test-acceptance-verification'};
let aiSendCalls=0;
let operationalEmailChecks=0,operationalEmailSends=0;
let googleMode:'GOOD'|'AUTH'|'UNKNOWN'|'OTHER'='GOOD',googleCodeCalls=0,googleRefreshCalls=0,googleMetadataCalls=0,googleMetadataFailure=false,googleShortRefresh=false,googleReadFailure=false,googleReadCalls=0,googleImportGrid=false;
const googleExportSheets=new Map<number,{properties:{sheetId:number;title:string;index:number;sheetType:string;gridProperties:{rowCount:number;columnCount:number}};rows:{values:{userEnteredValue:object}[]}[]}>();
let googleExportWrites=0,googleExportReads=0,googleExportLoseAck=false;
globalThis.fetch=async(target,init)=> { if(String(target)===testPayPalCertUrl)return new Response(testPayPalCertificate);
  if(String(target)==='https://oauth2.googleapis.com/token') {
    if(init?.method!=='POST'||init.redirect!=='error')throw Error('UNEXPECTED_GOOGLE_TOKEN_REQUEST');
    const body=new URLSearchParams(String(init.body));if(!body.get('client_secret')?.startsWith('BrowserGoogleSynthetic_'))return new Response('{}',{status:400,headers:{'content-type':'application/json'}});
    const code=body.get('grant_type')==='authorization_code';if(code){googleCodeCalls++;if(!body.get('code_verifier')||body.get('redirect_uri')!=='http://127.0.0.1:4100/api/google/callback')throw Error('UNEXPECTED_GOOGLE_PKCE');}else{if(body.get('grant_type')!=='refresh_token')throw Error('UNEXPECTED_GOOGLE_GRANT');googleRefreshCalls++;}
    if(googleMode==='UNKNOWN')throw Error('Synthetic lost Google token ACK');if(googleMode==='AUTH')return new Response('{}',{status:400,headers:{'content-type':'application/json'}});
    return new Response(JSON.stringify({access_token:'BrowserGoogleAccess_'+(googleCodeCalls+googleRefreshCalls),refresh_token:code?'BrowserGoogleRefresh_Synthetic':undefined,token_type:'Bearer',expires_in:!code&&googleShortRefresh?5:3600,scope:code?'openid https://www.googleapis.com/auth/drive.file':undefined}),{headers:{'content-type':'application/json'}});
  }
  if(String(target)==='https://openidconnect.googleapis.com/v1/userinfo') {
    if(init?.redirect!=='error'||!new Headers(init.headers).get('authorization')?.startsWith('Bearer BrowserGoogleAccess_'))throw Error('UNEXPECTED_GOOGLE_USERINFO');
    return new Response(JSON.stringify({sub:googleMode==='OTHER'?'BrowserSyntheticOtherGoogleAccount':'BrowserSyntheticGoogleAccount',name:'Ignored private synthetic profile',email:'unused@google.browser.test'}),{headers:{'content-type':'application/json'}});
  }
  if(String(target).startsWith('https://sheets.googleapis.com/')) {
    const u=new URL(String(target));
    if(u.pathname==='/v4/spreadsheets/BrowserSyntheticSpreadsheet_123:batchUpdate'){
      if(init?.method!=='POST'||init.redirect!=='error'||!new Headers(init.headers).get('authorization')?.startsWith('Bearer BrowserGoogleAccess_'))throw Error('UNEXPECTED_GOOGLE_EXPORT_WRITE');
      const body=JSON.parse(String(init.body)),properties=body.requests?.[0]?.addSheet?.properties,update=body.requests?.[1]?.updateCells;
      if(body.requests?.length!==2||!properties||properties.sheetId<27||googleExportSheets.has(properties.sheetId)||update?.start?.sheetId!==properties.sheetId||update.fields!=='userEnteredValue')throw Error('UNEXPECTED_GOOGLE_EXPORT_TARGET');
      googleExportWrites++;googleExportSheets.set(properties.sheetId,{properties:{...properties,index:27+googleExportSheets.size},rows:update.rows});
      if(googleExportLoseAck)throw Error('Synthetic export ACK lost after the committed write');
      return new Response(JSON.stringify({spreadsheetId:'BrowserSyntheticSpreadsheet_123',replies:[{addSheet:{properties}},{}]}),{headers:{'content-type':'application/json'}});
    }
    if(u.pathname==='/v4/spreadsheets/BrowserSyntheticSpreadsheet_123:getByDataFilter'){
      if(init?.method!=='POST'||init.redirect!=='error'||!new Headers(init.headers).get('authorization')?.startsWith('Bearer BrowserGoogleAccess_'))throw Error('UNEXPECTED_GOOGLE_EXPORT_READ');
      const body=JSON.parse(String(init.body)),g=body.dataFilters?.[0]?.gridRange,saved=googleExportSheets.get(g?.sheetId);
      if(body.dataFilters?.length!==1||!saved||!body.includeGridData||g.startColumnIndex!==0)throw Error('UNEXPECTED_GOOGLE_EXPORT_READ_SCOPE');
      googleExportReads++;return new Response(JSON.stringify({spreadsheetId:'BrowserSyntheticSpreadsheet_123',sheets:[{properties:saved.properties,data:[{startRow:g.startRowIndex,startColumn:g.startColumnIndex,rowData:saved.rows.slice(g.startRowIndex,g.endRowIndex)}]}]}),{headers:{'content-type':'application/json'}});
    }
    if(u.pathname==='/v4/spreadsheets/BrowserSyntheticSpreadsheet_123/values:batchGetByDataFilter'){
      if(init?.method!=='POST'||init.redirect!=='error'||!new Headers(init.headers).get('authorization')?.startsWith('Bearer BrowserGoogleAccess_'))throw Error('UNEXPECTED_GOOGLE_GRID');
      const body=JSON.parse(String(init.body)),g=body.dataFilters[0].gridRange;if(body.dataFilters.length!==1||g.sheetId!==0||body.majorDimension!=='ROWS'||body.valueRenderOption!=='FORMATTED_VALUE')throw Error('UNEXPECTED_GOOGLE_GRID_SCOPE');googleReadCalls++;
      if(googleReadFailure)return new Response('{}',{status:503,headers:{'content-type':'application/json'}});
      if(googleImportGrid){if(g.startColumnIndex!==1||g.endColumnIndex!==4)throw Error('UNEXPECTED_GOOGLE_IMPORT_RANGE');const rows:Record<number,(string|number|boolean)[]>={11:['name','n','b'],12:['<svg onload=window.googleImportXss=1>',0,false],13:['Google original source',2,true]};return new Response(JSON.stringify({spreadsheetId:'BrowserSyntheticSpreadsheet_123',valueRanges:[{dataFilters:body.dataFilters,valueRange:{majorDimension:'ROWS',range:'Original source!B11:D13',values:Array.from({length:g.endRowIndex-g.startRowIndex},(_,i)=>rows[g.startRowIndex+i+1]??[])}}]}),{headers:{'content-type':'application/json'}});}
      return new Response(JSON.stringify({spreadsheetId:'BrowserSyntheticSpreadsheet_123',valueRanges:[{dataFilters:body.dataFilters,valueRange:{majorDimension:'ROWS',range:'Renamed but same ID!A1:Z1000',values:Array.from({length:g.endRowIndex-g.startRowIndex-1},(_,i)=>Array.from({length:g.endColumnIndex-g.startColumnIndex},(_,col)=>col===0?'Row '+(g.startRowIndex+i+1):i===0?'<img src=x onerror=alert(1)>':i===1?false:i===2?0:'000123'))}}]}),{headers:{'content-type':'application/json'}});
    }
    if(u.pathname!=='/v4/spreadsheets/BrowserSyntheticSpreadsheet_123'||u.searchParams.get('includeGridData')!=='false'||init?.redirect!=='error'||!new Headers(init.headers).get('authorization')?.startsWith('Bearer BrowserGoogleAccess_'))throw Error('UNEXPECTED_GOOGLE_METADATA');
    googleMetadataCalls++;if(googleMetadataFailure)return new Response('{}',{status:503,headers:{'content-type':'application/json'}});
    return new Response(JSON.stringify({spreadsheetId:'BrowserSyntheticSpreadsheet_123',properties:{title:'Trusted spreadsheet <img src=x onerror=alert(1)>',locale:'fr_FR',timeZone:'Europe/Paris'},sheets:[...Array.from({length:27},(_,i)=>({properties:{sheetId:i,title:'Trusted worksheet '+i,index:i,sheetType:i===26?'OBJECT':'GRID',gridProperties:{rowCount:1000,columnCount:10}},data:[{private:'UNREQUESTED_SYNTHETIC_CELL'}]})),...Array.from(googleExportSheets.values(),s=>({properties:s.properties}))]}),{headers:{'content-type':'application/json'}});
  }
  const acceptanceSend=String(target)===`https://graph.facebook.com/v25.0/${acceptanceMessaging.senderId}/messages`;
  if(acceptanceSend||String(target)==='https://graph.facebook.com/v25.0/15550001111/messages') {
    const token=acceptanceSend?acceptanceMessaging.accessToken:'test-fake-token-not-a-real-account';
    if(init?.method!=='POST' || new Headers(init.headers).get('authorization')!=='Bearer '+token)throw new Error('UNEXPECTED_AI_SEND_REQUEST');
    const payload=JSON.parse(init.body as string);if(payload.type==='text' ? typeof payload.text?.body!=='string' : payload.type!=='template'||typeof payload.template?.name!=='string'||typeof payload.template?.language?.code!=='string')throw new Error('UNEXPECTED_AI_SEND_CONTENT');
    aiSendCalls++;return new Response(JSON.stringify({messages:[{id:'wamid.synthetic-ai-browser-'+aiSendCalls}]}));
  }
  if(String(target)==='https://api.openai.com/v1/responses') {
    if(init?.method!=='POST' || init.redirect!=='error')throw new Error('UNEXPECTED_AI_INFERENCE_REQUEST');
    if(!new Headers(init.headers).get('authorization')?.startsWith('Bearer BrowserSyntheticAI_'))return new Response('private synthetic failure',{ status:401 });
    const body=JSON.parse(init.body as string),data=JSON.parse(body.input[1].content);
    if(body.store!==false || body.tools.length || body.text.format.type!=='json_schema' || !body.text.format.strict)throw new Error('UNEXPECTED_AI_INFERENCE_BOUNDARY');
    if(body.text.format.name==='operations_topics') {
      const refs=data.references as {id:string;text:string}[];
      if(Object.keys(data).length!==1||JSON.stringify(data).includes('private-operations-example'))throw new Error('UNEXPECTED_AI_OPERATIONS_CONTEXT');
      const labels=refs.map(ref=>({id:ref.id,topic:ref.text.includes('What is the tuition')?'PRICING_QUESTION':
        ref.text.includes('tuition is too high')?'PRICE_OBJECTION':'OTHER'}));
      return new Response(JSON.stringify({status:'completed',output:[{type:'message',role:'assistant',status:'completed',content:[
        {type:'output_text',text:JSON.stringify({labels})}]}]}));
    }
    if(body.text.format.name==='copilot_rewrite') {
      if(data.draft!=='Please view [[VALUE_1]] and reply by day [[VALUE_2]]' || Object.keys(data).length!==1)throw new Error('UNEXPECTED_AI_REWRITE_CONTEXT');
      return new Response(JSON.stringify({status:'completed',output:[{type:'message',role:'assistant',status:'completed',content:[
        {type:'output_text',text:JSON.stringify({text:'Please review [[VALUE_1]] and reply by day [[VALUE_2]].'})}]}]}));
    }
    if(body.text.format.name==='copilot_explanation') {
      const refs=data.references as {id:string;text:string}[];
      if(!refs.every(ref=>ref.text.startsWith('INBOUND / CUSTOMER / ')) || JSON.stringify(data).includes('4242'))throw new Error('UNEXPECTED_AI_EXPLANATION_CONTEXT');
      const pricing=refs.find(ref=>ref.text.includes('What tuition should I budget for?'));
      const output=pricing?{intent:'PRICING_QUESTION',referenceIds:[pricing.id]}:{intent:'UNKNOWN',referenceIds:[]};
      return new Response(JSON.stringify({status:'completed',output:[{type:'message',role:'assistant',status:'completed',content:[
        {type:'output_text',text:JSON.stringify(output)}]}]}));
    }
    if(body.text.format.name==='automation_classification') {
      const evidence=data.references.find((item:{text:string})=>item.text.includes('enrollment schedule'));
      const option=data.options.find((item:{text:string})=>item.text==='Enrollment inquiry');
      if(!evidence||!option||JSON.stringify(data).includes('4242'))throw new Error('UNEXPECTED_AI_CLASSIFICATION_CONTEXT');
      return new Response(JSON.stringify({status:'completed',output:[{type:'message',role:'assistant',status:'completed',content:[
        {type:'output_text',text:JSON.stringify({optionId:option.id,referenceIds:[evidence.id]})}]}]}));
    }
    if(body.text.format.name==='customer_proposal') {
      const message=data.messages.find((m:{ id:string })=>m.id===data.currentMessageId)?.text ?? '';
      if(message.includes('Provider failure'))return new Response('private synthetic customer failure',{ status:401 });
      const proposal=message.startsWith('Misunderstanding fixture:') ? { decision:'HANDOFF',referenceIds:[],questionId:null,answerValue:null,sourceQuote:message,handoffReason:'REPEATED_MISUNDERSTANDING' }
        : message.startsWith('Question fixture:') ? {decision:'QUESTION',referenceIds:[],questionId:data.questions[0]?.id,answerValue:null,sourceQuote:null,handoffReason:null}
        : message.startsWith('Qualification fixture:') ? { decision:'QUALIFICATION',referenceIds:[],questionId:data.questions[0]?.id,answerValue:data.questions[0]?.type==='BOOLEAN' ? true : message.slice('Qualification fixture:'.length).trim(),sourceQuote:message,handoffReason:null }
        : { decision:message.includes('Unknown') || message.includes('Ignore') ? 'HANDOFF' : 'ANSWER',referenceIds:message.includes('Unknown') || message.includes('Ignore') ? [] : ['section:prices'],questionId:null,answerValue:null,sourceQuote:null,handoffReason:message.includes('Unknown') || message.includes('Ignore') ? 'UNKNOWN_ANSWER' : null };
      return new Response(JSON.stringify({ status:'completed',output:[{ type:'message',role:'assistant',status:'completed',content:[{ type:'output_text',text:JSON.stringify(proposal) }] }] }));
    }
    if(body.text.format.name==='copilot_summary' ? data.references.some((r:{ text:string })=>r.text.includes('Provider failure')) : data.question.includes('Provider failure'))return new Response('private synthetic provider failure',{ status:401 });
    const proposal=body.text.format.name==='copilot_summary' ? data.references.length ? { decision:'ANSWER',referenceIds:data.references.slice(-8).map((r:{ id:string })=>r.id),handoffReason:null } : { decision:'HANDOFF',referenceIds:[],handoffReason:'LOW_CONFIDENCE' } : data.question.includes('Unknown') || data.question.includes('Ignore') ? { decision:'HANDOFF',referenceIds:[],handoffReason:'UNKNOWN_ANSWER' } : { decision:'ANSWER',referenceIds:['section:prices'],handoffReason:null };
    return new Response(JSON.stringify({ status:'completed',output:[{ type:'message',role:'assistant',status:'completed',content:[{ type:'output_text',text:JSON.stringify(proposal) }] }] }));
  }
  if(String(target)==='https://api.openai.com/v1/models') {
    if(init?.method!=='GET' || init.redirect!=='error' || init.body)throw new Error('UNEXPECTED_AI_CATALOG_REQUEST');
    const authorization=new Headers(init.headers).get('authorization');
    if(!authorization?.startsWith('Bearer BrowserSyntheticAI_'))return new Response('synthetic auth failure',{ status:401 });
    return new Response(JSON.stringify({ object:'list',data:[{ id:'Browser-synthetic-model-a',object:'model',owned_by:'private synthetic metadata' },{ id:'Browser-synthetic-model-b',object:'model' }] }));
  }
  if(String(target).startsWith('https://api-m.sandbox.paypal.com/'))return paypalTransport.fetch(target,init);
  if(/^https:\/\/api\.sandbox\.getalma\.eu\/v1\/payments(?:\/payment_[A-Za-z0-9]+)?$/.test(String(target))) {
    if(init?.redirect!=='error')throw new Error('UNEXPECTED_ALMA_FINANCIAL_REQUEST');paymentCalls++;
    const authorization=new Headers(init.headers).get('authorization');if(!authorization?.startsWith('Alma-Auth '))return new Response('{}',{ status:401 });
    const merchant=authorization.includes('Rotated') ? 'merchant_BrowserRotated456' : 'merchant_BrowserSynthetic123';
    let resource:string;
    if(init.method==='POST' && String(target).endsWith('/v1/payments')) {
      const body=JSON.parse(init.body as string).payment;if(body.capture_method!=='automatic' || !body.ipn_callback_url || !body.custom_data.intentId || new Headers(init.headers).has('idempotency-key'))throw new Error('UNEXPECTED_ALMA_FINANCIAL_WRITE');
      resource='payment_'+body.custom_data.intentId.replaceAll('-','');almaWrites++;
      almaPayments.set(resource,{ intentId:body.custom_data.intentId,merchant,amount:body.purchase_amount,plan:{ installments_count:body.installments_count,deferred_months:body.deferred_months,deferred_days:body.deferred_days },captured:false });
      if(almaLoseResponse)throw new Error('synthetic lost response after accepted Alma write');
    }else if(init.method==='GET') { if(almaReadFailure)return new Response('{}',{ status:401 });resource=String(target).slice(String(target).lastIndexOf('/')+1); }
    else throw new Error('UNEXPECTED_ALMA_FINANCIAL_METHOD');
    const p=almaPayments.get(resource);if(!p)return new Response('{}',{ status:404 });
    return new Response(JSON.stringify({ id:resource,merchant_id:p.merchant,purchase_amount:p.amount,...p.plan,processing_status:p.captured ? 'captured' : 'awaiting_authorization',
      state:'paid',capture_method:'automatic',is_deferred_capture:false,amount_already_refunded:0,is_completely_refunded:false,
      custom_data:{ intentId:p.intentId },url:p.captured ? null : 'https://pay.sandbox.getalma.eu/'+resource }));
  }
  if(['https://api.sandbox.getalma.eu/v1/me/extended-data','https://api.sandbox.getalma.eu/v1/me/fee-plans?kind=general&only=all&deferred=true','https://api.sandbox.getalma.eu/v2/payments/eligibility'].includes(String(target))) {
    const assessing=String(target).endsWith('/eligibility');paymentCalls++;if(init?.method!==(assessing ? 'POST' : 'GET') || init.redirect!=='error')throw new Error('UNEXPECTED_ALMA_TEST_REQUEST');
    if(paymentFailure)return new Response('synthetic private provider error',{ status:401 });
    const key=new Headers(init.headers).get('authorization');
    if(!key || !key.startsWith('Alma-Auth '))return new Response('invalid auth',{ status:401 });
    if(assessing){ const body=JSON.parse(init.body as string);if(body.queries.length!==1 || body.origin!=='online')throw new Error('UNEXPECTED_ALMA_TEST_ELIGIBILITY');
      return new Response(JSON.stringify([{ ...body.queries[0],eligible:body.purchase_amount>=10000 && body.purchase_amount<=300000,customer_total_cost_amount:100,
        reasons:{ private:'private Alma underwriting' },payment_plan:[{ bank:'private Alma bank data' }] }])); }
    if(String(target).includes('/fee-plans'))return new Response(JSON.stringify([{ kind:'general',installments_count:3,deferred_months:0,deferred_days:0,allowed:true,min_purchase_amount:10000,max_purchase_amount:300000,private:'private Alma bank data' },
      { kind:'general',installments_count:1,deferred_months:0,deferred_days:30,allowed:false,min_purchase_amount:5000,max_purchase_amount:100000 }]));
    return new Response(JSON.stringify({ id:key.includes('Rotated') ? 'merchant_BrowserRotated456' : 'merchant_BrowserSynthetic123',
      name:'private Alma business data',bank_account:'private Alma bank data',email:'private@alma.browser.test',can_create_payments:true }));
  }
  throw new Error('UNEXPECTED_EXTERNAL_HTTP_IN_LOCAL_E2E'); };

process.env.APP_ORIGIN = 'http://127.0.0.1:4100';
process.env.CREDENTIAL_ENCRYPTION_KEY = randomBytes(32).toString('hex');
const db = createDatabase(connectionUrl);
await db`CREATE OR REPLACE FUNCTION ai_handoff_sla_now() RETURNS timestamptz LANGUAGE sql VOLATILE AS $$ SELECT clock_timestamp() $$`;
await db`CREATE OR REPLACE FUNCTION ai_local_action_now() RETURNS timestamptz LANGUAGE sql VOLATILE AS $$ SELECT clock_timestamp() $$`;
await db`DROP TRIGGER IF EXISTS e2e_reject_local_action ON lead_qualification_answer_history`;await db`DROP TRIGGER IF EXISTS e2e_reject_local_action ON notification_event`;await db`DROP TRIGGER IF EXISTS e2e_reject_local_action ON audit_log`;await db`DROP FUNCTION IF EXISTS e2e_reject_local_action_fixture()`;
await db`DROP TRIGGER IF EXISTS reject_sla_browser ON audit_log`;await db`DROP FUNCTION IF EXISTS reject_sla_browser_fixture()`;
const password = randomBytes(24).toString('hex'); const testToken = randomBytes(32).toString('hex');
const hash = await passwordHash(password);
await db.begin(async (tx) => { await tx`SET LOCAL client_min_messages TO warning`;
  await tx`TRUNCATE background_job CASCADE`; await tx`TRUNCATE organization CASCADE`; });
const org = (await db`INSERT INTO organization (name) VALUES ('Browser Test Organization') RETURNING id`)[0]!.id;
const branch = (await db`INSERT INTO branch (organization_id,name) VALUES (${org},'Browser Branch') RETURNING id`)[0]!.id;
const otherBranch = (await db`INSERT INTO branch (organization_id,name) VALUES (${org},'Other Branch') RETURNING id`)[0]!.id;
const users: Record<string,string> = {};
for (const [name,role,branchId] of [['admin','SUPER_ADMIN',null],['manager','MANAGER',branch],
  ['other','MANAGER',otherBranch],['agent','AGENT',branch],['second','AGENT',branch],['scope-staff','AGENT',branch],
  ['offboarding-agent','AGENT',branch]] as const)
  users[name] = (await db`INSERT INTO user_account (organization_id,branch_id,name,role,email,password_hash)
    VALUES (${org},${branchId},${'Browser '+name},${role},${name+'@browser.test'},${hash}) RETURNING id`)[0]!.id;
const campaign = (await db`INSERT INTO campaign (organization_id,branch_id,name,status,messaging_config)
  VALUES (${org},${branch},'Browser Campaign','ACTIVE','{"enabled":true}'::jsonb) RETURNING id`)[0]!.id;
const sourceCampaign=(await db`INSERT INTO campaign (organization_id,branch_id,name,source_kind)
  VALUES (${org},${branch},'Browser Intake Campaign','META') RETURNING id`)[0]!.id;
// Model prerequisite fixture, independent of the actual Source intake journey.
const noContactLead=(await db`INSERT INTO lead (organization_id,branch_id,campaign_id,source_kind,assigned_agent_id)
  VALUES (${org},${branch},${sourceCampaign},'META',${users.agent!}) RETURNING id`)[0]!.id;
const sourceScore=(await db`INSERT INTO field_definition (organization_id,branch_id,campaign_id,key,label,field_type,value_mode,validation)
  VALUES (${org},${branch},${sourceCampaign},'interest','Browser source score','NUMBER','SOURCE','{"min":0}'::jsonb) RETURNING id`)[0]!.id;
await db`INSERT INTO campaign_field (campaign_id,field_id,required_stage,editable_by_agent,editable_by_manager)
  VALUES (${sourceCampaign},${sourceScore},'LEAD_CREATION',false,false)`;
const connection = (await db`INSERT INTO integration_connection (organization_id,branch_id,kind,provider,name,status,config)
  VALUES (${org},${branch},'MESSAGING','META_WHATSAPP_CLOUD','Browser Connection','CONNECTED',
    '{"graphVersion":"v25.0","wabaId":"123456789"}'::jsonb) RETURNING id`)[0]!.id;
const secret = sealSecret(connection, JSON.stringify({ accessToken:'test-fake-token-not-a-real-account',appSecret:'test-customer-ai-e2e-secret',verifyToken:'test-customer-ai-verification' }));
await db`INSERT INTO connection_secret (connection_id,ciphertext,nonce,auth_tag)
  VALUES (${connection},${secret.ciphertext},${secret.nonce},${secret.authTag})`;
const sender = (await db`INSERT INTO messaging_sender
  (organization_id,connection_id,external_sender_id,display_name,health,operator_enabled,capabilities)
  VALUES (${org},${connection},'15550001111','Browser Sender','HEALTHY',true,${db.json({ text:true,template:true,...metaMediaCapabilities() })}) RETURNING id`)[0]!.id;
await db`UPDATE branch SET default_sender_id=${sender} WHERE id=${branch}`;
// Isolate the full acceptance journey from delivery-failure tests on the branch default.
const acceptanceMessagingConnection=(await db`INSERT INTO integration_connection(organization_id,branch_id,kind,provider,name,status,config)
  VALUES(${org},${branch},'MESSAGING','META_WHATSAPP_CLOUD','Browser Acceptance Messaging Connection','CONNECTED',
    ${db.json({graphVersion:'v25.0',wabaId:acceptanceMessaging.wabaId})}) RETURNING id`)[0]!.id;
const acceptanceSecret=sealSecret(acceptanceMessagingConnection,JSON.stringify({
  accessToken:acceptanceMessaging.accessToken,appSecret:acceptanceMessaging.appSecret,verifyToken:acceptanceMessaging.verifyToken}));
await db`INSERT INTO connection_secret(connection_id,ciphertext,nonce,auth_tag)
  VALUES(${acceptanceMessagingConnection},${acceptanceSecret.ciphertext},${acceptanceSecret.nonce},${acceptanceSecret.authTag})`;
await db`INSERT INTO messaging_sender(organization_id,connection_id,external_sender_id,display_name,health,operator_enabled,capabilities)
  VALUES(${org},${acceptanceMessagingConnection},${acceptanceMessaging.senderId},'Browser Acceptance Sender','HEALTHY',true,'{"text":true,"template":true}')`;
// The signed intake journey needs a ready sender independent of delivery failure tests.
const intakeMessagingConnection=(await db`INSERT INTO integration_connection (organization_id,branch_id,kind,provider,name,status,config)
  VALUES (${org},${branch},'MESSAGING','META_WHATSAPP_CLOUD','Browser Intake Messaging Connection','CONNECTED',
    '{"graphVersion":"v25.0","wabaId":"5621275203"}') RETURNING id`)[0]!.id;
const intakeMessagingAppSecret='test-intake-returning-e2e-secret';
const intakeMessagingSecret=sealSecret(intakeMessagingConnection,JSON.stringify({accessToken:'test-intake-token',
  appSecret:intakeMessagingAppSecret,verifyToken:'test-intake-verification'}));
await db`INSERT INTO connection_secret(connection_id,ciphertext,nonce,auth_tag)
  VALUES (${intakeMessagingConnection},${intakeMessagingSecret.ciphertext},${intakeMessagingSecret.nonce},${intakeMessagingSecret.authTag})`;
await db`INSERT INTO messaging_sender(organization_id,connection_id,external_sender_id,display_name,health,operator_enabled,capabilities)
  VALUES (${org},${intakeMessagingConnection},'15550001834','Browser Intake Sender','HEALTHY',true,'{"text":true}')`;
const staffSenderConnection=(await db`INSERT INTO integration_connection(organization_id,branch_id,kind,provider,name,status,config)
  VALUES(${org},${branch},'MESSAGING','META_WHATSAPP_CLOUD','Browser Staff Connection','CONNECTED',
    '{"graphVersion":"v25.0","wabaId":"5714285714"}') RETURNING id`)[0]!.id;
const staffSenderSecret=sealSecret(staffSenderConnection,JSON.stringify({accessToken:'staff-browser-synthetic-only'}));
await db`INSERT INTO connection_secret(connection_id,ciphertext,nonce,auth_tag)
 VALUES(${staffSenderConnection},${staffSenderSecret.ciphertext},${staffSenderSecret.nonce},${staffSenderSecret.authTag})`;
await db`INSERT INTO messaging_sender(organization_id,connection_id,external_sender_id,display_name,health,capabilities)
  VALUES(${org},${staffSenderConnection},'15550001741','Browser Staff Sender','HEALTHY','{"text":true,"template":true}')`;
await db`INSERT INTO provider_message_template(connection_id,external_template_id,name,language,status,components)
  VALUES (${staffSenderConnection},'browser_staff_notice','browser_staff_notice','en_US','APPROVED',
    '[{"type":"BODY","text":"<img src=x> You have a staff alert in the platform."}]')`;
async function controlledConversation(name:string,phone:string){
  const contact = (await db`INSERT INTO contact (organization_id,name,phone,phone_normalized)
    VALUES (${org},${name},${phone},${phone}) RETURNING id`)[0]!.id;
  await db`INSERT INTO messaging_consent (contact_id,channel,status,source) VALUES (${contact},'WHATSAPP','GRANTED','TEST')`;
  const lead = (await db`INSERT INTO lead (organization_id,branch_id,campaign_id,contact_id,source_kind,assigned_agent_id)
    VALUES (${org},${branch},${campaign},${contact},'MANUAL',${users.agent!}) RETURNING id`)[0]!.id;
  const cv = (await db`INSERT INTO conversation (lead_id,connection_id,sender_id,channel,participant_ref,controller_type,controller_user_id,state)
    VALUES (${lead},${connection},${sender},'WHATSAPP',${phone},'HUMAN',${users.agent!},'HUMAN_ACTIVE') RETURNING id`)[0]!.id;
  return {leadId:lead,conversationId:cv,contact};
}
const {leadId:lead,conversationId:cv,contact}=await controlledConversation('Browser Customer','+15550002222');
const untrusted = '<img src=x onerror="window.__customerXss=true"> Customer content';
await db`INSERT INTO conversation_message
  (conversation_id,connection_id,sender_id,direction,author_type,body,provider_message_id,delivery_state,received_at)
  VALUES (${cv},${connection},${sender},'INBOUND','CUSTOMER',${untrusted},'wamid.browser-inbound','RECEIVED',now()-interval '1 second')`;
const mediaContact=(await db`INSERT INTO contact (organization_id,name,phone,phone_normalized)
  VALUES (${org},'Browser Media Customer','+15550004444','+15550004444') RETURNING id`)[0]!.id;
await db`INSERT INTO messaging_consent (contact_id,channel,status,source) VALUES (${mediaContact},'WHATSAPP','GRANTED','TEST')`;
const mediaCampaign=(await db`INSERT INTO campaign (organization_id,branch_id,name,status,messaging_config)
  VALUES (${org},${branch},'Browser Media Campaign','ACTIVE','{"enabled":true}'::jsonb) RETURNING id`)[0]!.id;
const mediaLead=(await db`INSERT INTO lead (organization_id,branch_id,campaign_id,contact_id,source_kind,assigned_agent_id)
  VALUES (${org},${branch},${mediaCampaign},${mediaContact},'MANUAL',${users.agent!}) RETURNING id`)[0]!.id;
// Independent synthetic connection: the text journey deliberately leaves its connection WARNING after UNKNOWN.
const mediaConnection=(await db`INSERT INTO integration_connection (organization_id,branch_id,kind,provider,name,status,config)
  VALUES (${org},${branch},'MESSAGING','META_WHATSAPP_CLOUD','Browser Media Connection','CONNECTED',
    '{"graphVersion":"v25.0","wabaId":"987654321"}'::jsonb) RETURNING id`)[0]!.id;
const mediaSecret=sealSecret(mediaConnection,JSON.stringify({ accessToken:'test-only-media-fake',appSecret:'test-only-e2e-secret',verifyToken:'test-verify' }));
await db`INSERT INTO connection_secret (connection_id,ciphertext,nonce,auth_tag)
  VALUES (${mediaConnection},${mediaSecret.ciphertext},${mediaSecret.nonce},${mediaSecret.authTag})`;
const mediaSender=(await db`INSERT INTO messaging_sender
  (organization_id,connection_id,external_sender_id,display_name,health,operator_enabled,capabilities)
  VALUES (${org},${mediaConnection},'15550005555','Browser Media Sender','HEALTHY',true,
    ${db.json({ text:true,template:true,...metaMediaCapabilities() })}) RETURNING id`)[0]!.id;
await db`UPDATE campaign SET sender_override_id=${mediaSender} WHERE id=${mediaCampaign}`;
// Initial explicit sender configuration; the reference journey uses real Source intake results.
await db`UPDATE campaign SET sender_override_id=${mediaSender} WHERE id=${sourceCampaign}`;
const mediaCv=(await db`INSERT INTO conversation (lead_id,connection_id,sender_id,channel,participant_ref,controller_type,controller_user_id,state)
  VALUES (${mediaLead},${mediaConnection},${mediaSender},'WHATSAPP','+15550004444','HUMAN',${users.agent!},'HUMAN_ACTIVE') RETURNING id`)[0]!.id;
await db`INSERT INTO conversation_message
  (conversation_id,connection_id,sender_id,direction,author_type,body,provider_message_id,delivery_state,received_at)
  VALUES (${mediaCv},${mediaConnection},${mediaSender},'INBOUND','CUSTOMER','Browser media request','wamid.browser-media-inbound','RECEIVED',now()-interval '1 second')`;
let mode: 'accept'|'reject'|'unknown' = 'reject'; let providerCalls = 0;let mediaUploads=0;let sampleUploads=0;
let sourceFailure=false;let sourceCatalogCalls=0;
let sourceSubscribed=false;let sourceSubscriptionFailure=false;
let sourceRetrievalFailure=false;let sourceRetrievalCalls=0;
let paymentFailure=false;let paymentCalls=0;let paymentChargesEnabled=false;
let paymentCurrencies=['USD','EUR'];
const paymentSessions=new Map<string,CheckoutSnapshot>();
let paymentReceiptAuthFailure=false;
const checkoutAdapter:PaymentCheckoutAdapter={ currencyPrecision:stripeCurrencyPrecision,idempotencyRetentionMs:86400000,
  async create(config,_credentials,intent) {
    if(!paymentSessions.has(intent.id)) { const sessionId='cs_test_'+intent.id.replaceAll('-','');
      paymentSessions.set(intent.id,{ sessionId,url:'https://checkout.stripe.com/c/pay/'+sessionId,expiresAt:new Date(Date.now()+3600000).toISOString(),
        mode:config.mode,currency:intent.money.currency,minor:intent.money.minor,intentId:intent.id,status:'OPEN',paymentStatus:'UNPAID',paymentRef:null }); }
    return structuredClone(paymentSessions.get(intent.id)!);
  },async retrieve(_config,_credentials,intent,sessionId) { if(paymentReceiptAuthFailure)throw new PaymentCheckoutError('PAYMENT_PROVIDER_AUTH_FAILED','REJECTED');
    const result=paymentSessions.get(intent.id);if(!result || result.sessionId!==sessionId)throw new Error('Test Session mismatch');return structuredClone(result); },
};
const templates:ProviderTemplate[]=[{ externalId:'7000',name:'header_only_template',language:'en_US',category:'UTILITY',status:'APPROVED',
  components:[{ type:'HEADER',format:'TEXT',text:'Welcome {{1}}',example:{ header_text:['Approval sample only'] } },
    { type:'BODY',text:'Fixed body' }] },
  { externalId:'7001',name:'malformed_provider_template',language:'en_US',category:'UTILITY',status:'APPROVED',
    components:[null,{ type:'HEADER',format:'TEXT',text:{ untrusted:'not a text value' } },{ type:'BODY',text:'Malformed metadata' }] }];
const acceptanceTemplates:ProviderTemplate[]=[];
await mkdir(resolve('.local/e2e'),{ recursive:true });const mediaRoot=await mkdtemp(resolve('.local/e2e/media-'));
const storage=localMediaStorage(mediaRoot);
const identityTestMail:{to:string;text:string}[]=[];
const identityBrowserAdapter:IdentityEmailAdapter={
  async verify(settings) { if(settings.host!=='identity.smtp.example.test') throw Error('Unexpected synthetic identity SMTP host'); },
  async send(settings,_password,message) {
    await this.verify(settings,_password);
    if(!message.to.endsWith('@browser.test')) throw Error('Unexpected synthetic identity recipient');
    identityTestMail.push({to:message.to,text:message.text});
  },
};
const managedBrowserAdapters={OPENAI:{simulate:async()=>{throw new Error('Unexpected managed inference in browser setup fixture');}}};
const managedBrowserRuntime=await configuredAIRuntime(db,managedBrowserAdapters);
const verificationMessages=new Map<string,string>();
const app = await buildApp(db, { logger:false,globalRateLimitMax:10000,mediaStorage:storage,aiReadTestAdapters:aiInferenceAdapters,emailAdapter:identityBrowserAdapter,
  destinationVerificationTransport:async ({address,code})=>{verificationMessages.set(address,code);},
  aiConnectionAdapters,
  aiManagedSyntheticAdapters:managedBrowserAdapters,
  operationalEmailAdapters:{SMTP:{verify:async(settings,password)=>{if(!settings.host.endsWith('.example.test')||!password.startsWith('BrowserSyntheticEmail_'))throw Error('Unexpected synthetic email account');operationalEmailChecks++;if(settings.host.startsWith('failed.'))throw Error('Synthetic private SMTP response must not be returned');},send:async()=>{operationalEmailSends++;throw Error('Connection setup must not send mail');}}},
  // Isolate loopback browser scenarios while retaining each route's actual limits.
  // Only this guarded test entrypoint reads this header; the production server uses request.ip.
  rateLimitKeyGenerator:(request)=>request.ip+':'+String(request.headers['x-e2e-rate-scope'] ?? 'shared').slice(0,100),
  paymentConnectionAdapters:{ ALMA:almaConnectionAdapter,PAYPAL:{ verify:async(config)=>{ paymentCalls++;if(paymentFailure)throw new PaymentProviderError('PAYMENT_PROVIDER_AUTH_FAILED');return { mode:config.mode }; },
    inspectWebhook:async(config,_credentials,id)=> { paymentCalls++;if(paymentFailure)throw new PaymentProviderError('PAYMENT_PROVIDER_AUTH_FAILED');
      const w=(await db`SELECT callback_url FROM payment_webhook WHERE external_endpoint_id=${id} ORDER BY created_at DESC LIMIT 1`)[0];
      if(!w)throw new PaymentProviderError('PAYMENT_PROVIDER_RESPONSE_INVALID');
      return { mode:config.mode,endpointId:id,url:w.callback_url,enabled:true,enabledEvents:[...paypalPaymentEvents] }; } },
    STRIPE:{ verify:async(config)=>{ paymentCalls++;if(paymentFailure)throw new PaymentProviderError('PAYMENT_PROVIDER_AUTH_FAILED');return { mode:config.mode }; },
    inspect:async(config)=>{ paymentCalls++;if(paymentFailure)throw new PaymentProviderError('PAYMENT_PROVIDER_UNAVAILABLE');return { mode:config.mode,options:{ accountRef:'acct_BrowserSynthetic123',country:'US',defaultCurrency:paymentCurrencies[0]!,
      currencies:paymentCurrencies,paymentMethods:['card','ach'],chargesEnabled:paymentChargesEnabled,cardPayments:paymentChargesEnabled ? 'ACTIVE' : 'PENDING' } }; },
    inspectWebhook:async(config,_credentials,id)=>{ paymentCalls++;if(paymentFailure)throw new PaymentProviderError('PAYMENT_PROVIDER_AUTH_FAILED');
      const w=(await db`SELECT callback_url FROM payment_webhook WHERE external_endpoint_id=${id} ORDER BY created_at DESC LIMIT 1`)[0];
      if(!w)throw new PaymentProviderError('PAYMENT_PROVIDER_RESPONSE_INVALID');
      return { mode:config.mode,endpointId:id,url:w.callback_url,enabled:true,enabledEvents:['checkout.session.completed','checkout.session.async_payment_succeeded','checkout.session.async_payment_failed','checkout.session.expired'] }; } } },
  leadSourceSubscriptionAdapter:{ check:async(input)=> {
    if (input.page.externalId!=='100001' || input.config.appId!=='700001') throw new Error('Unexpected browser source subscription');
    if (sourceSubscriptionFailure) throw new SourceProviderError('SOURCE_PROVIDER_AUTH_FAILED');
    if (input.subscribe) sourceSubscribed=true;return { subscribed:sourceSubscribed };
  } },
  leadSourceCatalogAdapter:{
    discoverPages:async()=> { sourceCatalogCalls++;if (sourceFailure) throw new SourceProviderError('SOURCE_PROVIDER_AUTH_FAILED');
      return [{ externalId:'100001',name:'Browser Page <b>literal</b>',accessToken:'synthetic-browser-page-private-token' }]; },
    discoverForms:async(_config,page)=> { sourceCatalogCalls++;if (page.externalId!=='100001') throw new Error('Unexpected browser Page');
      return [{ externalId:'200001',name:'Browser Form',status:'ACTIVE',questions:[{ key:'interest',externalId:'question-1',
        type:'CUSTOM',label:'Interest <img src=x onerror=alert(1)>',options:[{ key:'yes',value:'Yes <b>literal</b>' }] },
        { key:'full_name',externalId:'question-2',type:'CUSTOM',label:'Full name',options:[] },
        { key:'phone',externalId:'question-3',type:'CUSTOM',label:'Phone',options:[] }] }]; },
  },
  mediaScanner:{ scan:async()=>({ clean:true,version:'BrowserFakeScanner/test-only' }) },
  messagingSendAdapter:{ sendText:async()=> { throw new Error('Unexpected operational freeform send'); },
    sendTemplate:async()=>({ providerMessageId:'wamid.browser-operational' }) },
  messagingTemplateAdapter:{
    list:async(config)=>config.wabaId===acceptanceMessaging.wabaId?acceptanceTemplates:
      ['987654321','123456789'].includes(config.wabaId)?templates:[],
    create:async(config,_credentials,input)=> {
      const dedicated=config.wabaId===acceptanceMessaging.wabaId;
      if (!dedicated&&!['987654321','123456789'].includes(config.wabaId)) throw new Error('Unexpected test connection');
      const catalog=dedicated?acceptanceTemplates:templates;
      const template:ProviderTemplate={ externalId:String((dedicated?9000:8000)+catalog.length),name:input.name,language:input.language,
        category:input.category,status:'PENDING',components:[
          ...(input.mediaHeader ? [{ type:'HEADER',format:input.mediaHeader.format,example:{ header_handle:[input.mediaHeader.handle] } }] : []),
          ...(input.header ? [{ type:'HEADER',format:'TEXT',text:input.header,
            ...(input.headerExample ? { example:{ header_text:[input.headerExample] } } : {}) }] : []),
          { type:'BODY',text:input.body,...(input.examples?.length ? { example:{ body_text:[input.examples] } } : {}) },
          ...(input.footer ? [{ type:'FOOTER',text:input.footer }] : []),...(input.buttons ? [{ type:'BUTTONS',buttons:input.buttons.map((button)=>
            button.type==='URL' && input.urlExample ? { ...button,example:[renderTemplateUrl(button.url,input.urlExample)] } : button) }] : [])] };
      catalog.push(template);return template;
    },
  } });
app.post<{Body:{address:string}}>('/__test__/destination-verification',async request=>{
  if(typeof request.headers.authorization!=='string'||!safeTokenEqual(request.headers.authorization,'Bearer '+testToken))throw new HttpError(403,'TEST_CONTROL_DENIED');
  const code=verificationMessages.get(request.body?.address);
  verificationMessages.delete(request.body?.address);
  return {code};
});
app.post<{Body:{eventId:string;userId:string}}>('/__test__/notification-link',async request=>{
  if(typeof request.headers.authorization!=='string'||!safeTokenEqual(request.headers.authorization,'Bearer '+testToken))throw new HttpError(403,'TEST_CONTROL_DENIED');
  const {notificationLinkButton}=await import('../src/notification-link.js');
  const origin='https://platform.example.test';
  const button=notificationLinkButton([{type:'BODY',text:'Synthetic notice'},{type:'BUTTONS',buttons:[
    {type:'URL',url:origin+'/#notice={{1}}'},
  ]}],request.body.eventId,request.body.userId,origin);
  if(!button)throw new HttpError(400,'TEST_INVALID_NOTIFICATION_LINK');
  return {token:button.suffix};
});
app.post<{Body:{lostResponse?:boolean}}>('/__test__/identity-delivery',async request=>{
  if(typeof request.headers.authorization!=='string'||!safeTokenEqual(request.headers.authorization,'Bearer '+testToken))throw new HttpError(403,'TEST_CONTROL_DENIED');
  const adapter=request.body?.lostResponse?{...identityBrowserAdapter,send:async()=>{throw new Error('Synthetic loss of SMTP response');}}:identityBrowserAdapter;
  await processOneIdentityEmailJob(db,adapter);
  return {message:identityTestMail.shift()??null};
});
app.post<{Body:{reject?:boolean;unavailable?:boolean}}>('/__test__/import-files',{schema:{body:{type:'object',additionalProperties:false,properties:{reject:{type:'boolean'},unavailable:{type:'boolean'}}}}},async request=>{
 if(typeof request.headers.authorization!=='string'||!safeTokenEqual(request.headers.authorization,'Bearer '+testToken))throw new HttpError(403,'TEST_CONTROL_DENIED');
 const processed=await processOneImportFile(db,{storage,retryDelaySeconds:0,scanner:{scan:async()=>{if(request.body.unavailable)throw new Error('Synthetic scanner outage');return {clean:!request.body.reject,version:'BrowserFakeScanner/test-only'};}}});const reviewed=await processOneImportReview(db,{retryDelaySeconds:0});return {processed,reviewed};
});
app.post<{Body:{limit?:number;failSubmissionId?:string;fail?:boolean}}>('/__test__/import-intake',{schema:{body:{type:'object',additionalProperties:false,properties:{limit:{type:'integer',minimum:1,maximum:100},failSubmissionId:{type:'string',format:'uuid'},fail:{type:'boolean'}}}}},async request=>{
 if(typeof request.headers.authorization!=='string'||!safeTokenEqual(request.headers.authorization,'Bearer '+testToken))throw new HttpError(403,'TEST_CONTROL_DENIED');
 if(request.body.failSubmissionId){
  if(!(await db`SELECT 1 FROM source_submission WHERE id=${request.body.failSubmissionId} AND organization_id=${org} AND import_dataset_id IS NOT NULL`).length)throw new HttpError(404,'SYNTHETIC_IMPORT_NOT_FOUND');
  await db`CREATE TABLE IF NOT EXISTS e2e_import_failure(submission_id uuid PRIMARY KEY REFERENCES source_submission(id),enabled boolean NOT NULL)`;
  await db`INSERT INTO e2e_import_failure VALUES(${request.body.failSubmissionId},${request.body.fail??false}) ON CONFLICT(submission_id) DO UPDATE SET enabled=excluded.enabled`;
  await db`CREATE OR REPLACE FUNCTION e2e_import_intake_failure() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.action='IMPORT_ATTEMPT_STARTED' AND EXISTS(SELECT 1 FROM e2e_import_failure WHERE submission_id::text=NEW.target_id AND enabled) THEN RAISE EXCEPTION 'Synthetic import outage';END IF;RETURN NEW;END $$`;
  await db`DROP TRIGGER IF EXISTS e2e_import_intake_failure ON audit_log`;await db`CREATE TRIGGER e2e_import_intake_failure BEFORE INSERT ON audit_log FOR EACH ROW EXECUTE FUNCTION e2e_import_intake_failure()`;
 }
 let processed=0;for(let i=0;i<(request.body.limit??1);i++){if(!await processOneImportIntake(db,{retryDelaySeconds:0}))break;processed++;}return {processed};
});
app.post<{Body:{failJobId?:string;fail?:boolean}}>('/__test__/exports',{schema:{body:{type:'object',additionalProperties:false,properties:{failJobId:{type:'string',format:'uuid'},fail:{type:'boolean'}}}}},async request=>{
 if(typeof request.headers.authorization!=='string'||!safeTokenEqual(request.headers.authorization,'Bearer '+testToken))throw new HttpError(403,'TEST_CONTROL_DENIED');
 if(request.body.failJobId){
  if(!(await db`SELECT 1 FROM lead_export_job WHERE id=${request.body.failJobId} AND organization_id=${org}`).length)throw new HttpError(404,'SYNTHETIC_EXPORT_NOT_FOUND');
  await db`CREATE TABLE IF NOT EXISTS e2e_export_failure(job_id uuid PRIMARY KEY REFERENCES lead_export_job(id),enabled boolean NOT NULL)`;
  await db`INSERT INTO e2e_export_failure VALUES(${request.body.failJobId},${request.body.fail??false}) ON CONFLICT(job_id) DO UPDATE SET enabled=excluded.enabled`;
  await db`CREATE OR REPLACE FUNCTION e2e_reject_export() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.action='LEAD_EXPORT_STATE_CHANGED' AND NEW.detail->>'state'='DONE' AND EXISTS(SELECT 1 FROM e2e_export_failure WHERE job_id::text=NEW.target_id AND enabled) THEN RAISE EXCEPTION 'SyntheticExportFailure';END IF;RETURN NEW;END $$`;
  await db`DROP TRIGGER IF EXISTS e2e_reject_export ON audit_log`;await db`CREATE TRIGGER e2e_reject_export BEFORE INSERT ON audit_log FOR EACH ROW EXECUTE FUNCTION e2e_reject_export()`;
 }
 let processed=0;while(processed<100&&await processOneExport(db))processed++;return {processed};
});
app.post<{Body:{steps?:number}}>('/__test__/google-export-preparation',{schema:{body:{type:'object',additionalProperties:false,properties:{steps:{type:'integer',minimum:0,maximum:20}}}}},async request=>{
 if(typeof request.headers.authorization!=='string'||!safeTokenEqual(request.headers.authorization,'Bearer '+testToken))throw new HttpError(403,'TEST_CONTROL_DENIED');
 let processed=0;for(let i=0;i<(request.body.steps??1);i++){if(!await processOneGoogleExportPreparation(db))break;processed++;}return {processed};
});
app.get('/',async (_request,reply)=>reply.type('text/html').send(await readFile(resolve('dist-web/index.html'))));
app.post<{Body:{mode?:'GOOD'|'AUTH'|'UNKNOWN'|'OTHER';metadataFailure?:boolean;shortRefresh?:boolean;readFailure?:boolean;importGrid?:boolean;exportLoseAck?:boolean;clearExportSheets?:boolean}}>('/__test__/google',{
 schema:{body:{type:'object',additionalProperties:false,properties:{mode:{enum:['GOOD','AUTH','UNKNOWN','OTHER']},metadataFailure:{type:'boolean'},shortRefresh:{type:'boolean'},readFailure:{type:'boolean'},importGrid:{type:'boolean'},exportLoseAck:{type:'boolean'},clearExportSheets:{type:'boolean'}}}}
},async request=>{
 if(typeof request.headers.authorization!=='string'||!safeTokenEqual(request.headers.authorization,'Bearer '+testToken))throw new HttpError(403,'TEST_CONTROL_DENIED');
 if(request.body.mode)googleMode=request.body.mode;if(request.body.metadataFailure!==undefined)googleMetadataFailure=request.body.metadataFailure;if(request.body.shortRefresh!==undefined)googleShortRefresh=request.body.shortRefresh;if(request.body.readFailure!==undefined)googleReadFailure=request.body.readFailure;if(request.body.importGrid!==undefined)googleImportGrid=request.body.importGrid;if(request.body.exportLoseAck!==undefined)googleExportLoseAck=request.body.exportLoseAck;if(request.body.clearExportSheets)googleExportSheets.clear();return {googleCodeCalls,googleRefreshCalls,googleMetadataCalls,googleReadCalls,googleExportWrites,googleExportReads};
});
app.post<{Body:{steps?:number}}>('/__test__/google-export-delivery',{schema:{body:{type:'object',additionalProperties:false,properties:{steps:{type:'integer',minimum:0,maximum:20}}}}},async request=>{
 if(typeof request.headers.authorization!=='string'||!safeTokenEqual(request.headers.authorization,'Bearer '+testToken))throw new HttpError(403,'TEST_CONTROL_DENIED');
 let processed=0;for(let i=0;i<(request.body.steps??1);i++){if(!await processOneGoogleExportDelivery(db))break;processed++;}return {processed};
});
app.post('/__test__/operational-email',async request=>{
 if(typeof request.headers.authorization!=='string'||!safeTokenEqual(request.headers.authorization,'Bearer '+testToken))throw new HttpError(403,'TEST_CONTROL_DENIED');
 return {checks:operationalEmailChecks,sends:operationalEmailSends};
});
app.post<{Body:{steps?:number}}>('/__test__/email-publications',{schema:{body:{type:'object',additionalProperties:false,
 properties:{steps:{type:'integer',minimum:0,maximum:100}}}}},async request=>{
 if(typeof request.headers.authorization!=='string'||!safeTokenEqual(request.headers.authorization,'Bearer '+testToken))throw new HttpError(403,'TEST_CONTROL_DENIED');
 let processed=0;for(let i=0;i<(request.body.steps??1);i++){if(!await processOneEmailPublication(db))break;processed++;}
 return {processed,sends:operationalEmailSends};
});
app.post('/__test__/email-dispatch',async request=>{
 if(typeof request.headers.authorization!=='string'||!safeTokenEqual(request.headers.authorization,'Bearer '+testToken))throw new HttpError(403,'TEST_CONTROL_DENIED');
 let sends=0;
 for(let i=0;i<20;i++){
  if(!await processOneNotificationEmail(db,async(settings,password,message)=>{
   if(settings.host!=='queue.smtp.example.test'||password!=='BrowserSyntheticEmail_Queue'||!message.to.endsWith('@browser.test'))
    throw Error('Unexpected email fixture');
   sends++;
   if(message.to==='agent@browser.test')throw Error('Synthetic SMTP acknowledgement lost');
  }))break;
 }
 return {sends};
});
app.post('/__test__/lead-attention',async request=>{
 if(typeof request.headers.authorization!=='string'||!safeTokenEqual(request.headers.authorization,'Bearer '+testToken))throw new HttpError(403,'TEST_CONTROL_DENIED');
 for(let i=0;i<100;i++)if(!await processOneLeadAttentionNotification(db))break;
 return {ok:true};
});
app.post('/__test__/operational-alerts',async request=>{
 if(typeof request.headers.authorization!=='string'||!safeTokenEqual(request.headers.authorization,'Bearer '+testToken))throw new HttpError(403,'TEST_CONTROL_DENIED');
 for(let i=0;i<100;i++)if(!await processOneInboundEvent(db))break;
 for(let i=0;i<100;i++)if(!await processOneOperationalNotification(db))break;
 return {connectionId:connection};
});
app.post('/__test__/staff-messaging-publication',async request=>{
 if(typeof request.headers.authorization!=='string'||!safeTokenEqual(request.headers.authorization,'Bearer '+testToken))throw new HttpError(403,'TEST_CONTROL_DENIED');
 for(let i=0;i<100;i++)if(!await processOneStaffMessagingPublication(db))break;
 return {ok:true};
});
app.post<{Body:{leadId:string}}>('/__test__/staff-messaging-publication-failure',{
 schema:{body:{type:'object',additionalProperties:false,required:['leadId'],properties:{leadId:{type:'string',format:'uuid'}}}},
},async request=>{
 if(typeof request.headers.authorization!=='string'||!safeTokenEqual(request.headers.authorization,'Bearer '+testToken))throw new HttpError(403,'TEST_CONTROL_DENIED');
 return db.begin(async tx=>{
  const [job]=await tx`SELECT p.event_id,p.language FROM staff_messaging_publication p JOIN notification_event e ON e.id=p.event_id
   WHERE e.lead_id=${request.body.leadId} AND e.organization_id=${org} AND e.event_type='LEAD_ASSIGNED' AND p.state='WAITING'`;
  if(!job)throw new HttpError(404,'SYNTHETIC_STAFF_PUBLICATION_NOT_FOUND');
  await tx`CREATE FUNCTION e2e_fail_staff_messaging_audience() RETURNS trigger LANGUAGE plpgsql AS $$
   BEGIN IF NEW.action='STAFF_MESSAGING_AUDIENCE_PREPARED' THEN RAISE EXCEPTION 'Synthetic audience preparation failure';END IF;RETURN NEW;END $$`;
  await tx`CREATE TRIGGER e2e_fail_staff_messaging_audience BEFORE INSERT ON audit_log
   FOR EACH ROW EXECUTE FUNCTION e2e_fail_staff_messaging_audience()`;
  for(let attempt=0;attempt<5;attempt++){
   await tx`UPDATE staff_messaging_publication SET run_at=clock_timestamp()
    WHERE event_id=${job.event_id} AND language=${job.language}`;
   await tx`SELECT materialize_staff_messaging_page(${job.event_id},${job.language})`;
  }
  await tx`DROP TRIGGER e2e_fail_staff_messaging_audience ON audit_log`;
  await tx`DROP FUNCTION e2e_fail_staff_messaging_audience()`;
  return {id:job.event_id};
 });
});
app.post<{Body:{result:'ACK'|'UNKNOWN'}}>('/__test__/staff-messaging-dispatch',{
 schema:{body:{type:'object',additionalProperties:false,required:['result'],properties:{result:{enum:['ACK','UNKNOWN']}}}},
},async request=>{
 if(typeof request.headers.authorization!=='string'||!safeTokenEqual(request.headers.authorization,'Bearer '+testToken))throw new HttpError(403,'TEST_CONTROL_DENIED');
 let calls=0;
 const worked=await processOneStaffMessagingDispatch(db,{META_WHATSAPP_CLOUD:async input=>{
  calls++;
  if(input.credentials.accessToken!=='staff-browser-synthetic-only'||input.recipient!=='+15550074302' || input.externalSenderId!=='15550001741')
   throw Error('Unexpected synthetic staff dispatch');
  if(request.body.result==='UNKNOWN')throw Error('Synthetic provider response was lost');
  return {providerMessageId:'wamid.browser-staff-dispatch'};
 }});
 return {worked,calls};
});
app.post<{Body:{steps?:number}}>('/__test__/google-capture',{schema:{body:{type:'object',additionalProperties:false,properties:{steps:{type:'integer',minimum:0,maximum:20}}}}},async request=>{
 if(typeof request.headers.authorization!=='string'||!safeTokenEqual(request.headers.authorization,'Bearer '+testToken))throw new HttpError(403,'TEST_CONTROL_DENIED');
 let processed=0;for(let i=0;i<(request.body.steps??1);i++){if(!await processOneGoogleCapture(db))break;processed++;}return {processed,leadCount:(await db`SELECT count(*)::int n FROM lead WHERE organization_id=${org}`)[0]!.n};
});
app.post<{Body:{phase?:'MATCH'|'EXECUTE';failRuleId?:string;fail?:boolean}}>('/__test__/automation',{
 schema:{body:{type:'object',additionalProperties:false,properties:{phase:{enum:['MATCH','EXECUTE']},failRuleId:{type:'string',format:'uuid'},fail:{type:'boolean'}}}},
},async request=>{
 if(typeof request.headers.authorization!=='string'||!safeTokenEqual(request.headers.authorization,'Bearer '+testToken))throw new HttpError(403,'TEST_CONTROL_DENIED');
 if(request.body.failRuleId){
  if(!(await db`SELECT 1 FROM automation_rule WHERE id=${request.body.failRuleId} AND organization_id=${org}`).length)throw new HttpError(404,'SYNTHETIC_RULE_NOT_FOUND');
  await db`CREATE TABLE IF NOT EXISTS e2e_automation_failure(rule_id uuid PRIMARY KEY REFERENCES automation_rule(id),enabled boolean NOT NULL)`;
  await db`INSERT INTO e2e_automation_failure VALUES(${request.body.failRuleId},${request.body.fail??false}) ON CONFLICT(rule_id) DO UPDATE SET enabled=excluded.enabled`;
  await db`CREATE OR REPLACE FUNCTION e2e_reject_automation() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.action='AUTOMATION_ACTION_APPLIED' AND EXISTS(SELECT 1 FROM e2e_automation_failure WHERE rule_id::text=(NEW.detail->>'ruleId') AND enabled) THEN RAISE EXCEPTION 'SyntheticAutomationFailure';END IF;RETURN NEW;END $$`;
  await db`DROP TRIGGER IF EXISTS e2e_reject_automation ON audit_log`;await db`CREATE TRIGGER e2e_reject_automation BEFORE INSERT ON audit_log FOR EACH ROW EXECUTE FUNCTION e2e_reject_automation()`;
 }
 let processed=0;
 if(request.body.phase){const process=request.body.phase==='MATCH'?processOneAutomationMatch:processOneAutomationExecution;while(processed<100&&await process(db))processed++;}
 return {processed};
});
let attentionSendCalls=0;
// Keep the unresolved delivery in the shared history fixture intact.
app.post('/__test__/external-contact',async request=>{
 if(typeof request.headers.authorization!=='string'||!safeTokenEqual(request.headers.authorization,'Bearer '+testToken))throw new HttpError(403,'TEST_CONTROL_DENIED');
 return controlledConversation('External contact customer','+15550002227');
});
app.post<{Body:{fixture?:boolean;process?:boolean;unknownMessageId?:string;failConversationId?:string;fail?:boolean}}>('/__test__/conversation-notifications',{
 schema:{body:{type:'object',additionalProperties:false,properties:{fixture:{type:'boolean'},process:{type:'boolean'},unknownMessageId:{type:'string',format:'uuid'},failConversationId:{type:'string',format:'uuid'},fail:{type:'boolean'}}}},
},async request=>{
 if(typeof request.headers.authorization!=='string'||!safeTokenEqual(request.headers.authorization,'Bearer '+testToken))throw new HttpError(403,'TEST_CONTROL_DENIED');
 if(request.body.fixture)return db.begin(async tx=>{
  const conn=(await tx`INSERT INTO integration_connection(organization_id,branch_id,kind,provider,name,status,config) VALUES(${org},${branch},'MESSAGING','META_WHATSAPP_CLOUD','Synthetic attention connection','CONNECTED','{"wabaId":"123456789","graphVersion":"v25.0"}') RETURNING id`)[0]!.id;
  const key=sealSecret(conn,JSON.stringify({accessToken:'SyntheticAttentionBrowserOnly',appSecret:'SyntheticAttentionSecret',verifyToken:'SyntheticAttentionVerify'}));
  await tx`INSERT INTO connection_secret(connection_id,ciphertext,nonce,auth_tag) VALUES(${conn},${key.ciphertext},${key.nonce},${key.authTag})`;
  const senderId=(await tx`INSERT INTO messaging_sender(organization_id,connection_id,external_sender_id,display_name,health,operator_enabled,capabilities) VALUES(${org},${conn},'15551110000','Synthetic attention sender','HEALTHY',true,'{"text":true}') RETURNING id`)[0]!.id;
  const campaignId=(await tx`INSERT INTO campaign(organization_id,branch_id,name,status,messaging_config,sender_override_id) VALUES(${org},${branch},'Browser attention campaign','ACTIVE','{"enabled":true}',${senderId}) RETURNING id`)[0]!.id;
  const contactId=(await tx`INSERT INTO contact(organization_id,name,phone,phone_normalized) VALUES(${org},'Attention test contact','+15551112222','+15551112222') RETURNING id`)[0]!.id;
  await tx`INSERT INTO messaging_consent(contact_id,channel,status,source) VALUES(${contactId},'WHATSAPP','GRANTED','SYNTHETIC')`;
  const leadId=(await tx`INSERT INTO lead(organization_id,branch_id,campaign_id,contact_id,source_kind,assigned_agent_id) VALUES(${org},${branch},${campaignId},${contactId},'MANUAL',${users.agent!}) RETURNING id`)[0]!.id;
  const conversationId=(await tx`INSERT INTO conversation(lead_id,connection_id,sender_id,channel,participant_ref,controller_type,controller_user_id,state) VALUES(${leadId},${conn},${senderId},'WHATSAPP','+15551112222','HUMAN',${users.agent!},'HUMAN_ACTIVE') RETURNING id`)[0]!.id;
  await tx`INSERT INTO conversation_message(conversation_id,connection_id,sender_id,direction,author_type,body,provider_message_id,delivery_state,received_at) VALUES(${conversationId},${conn},${senderId},'INBOUND','CUSTOMER','Synthetic attention question',${'wamid.attention-'+conversationId},'RECEIVED',now()-interval '1 second')`;
  return {leadId,conversationId,campaignId,connectionId:conn};
 });
 if(request.body.unknownMessageId){
  const target=(await db`SELECT m.body,m.conversation_id FROM conversation_message m JOIN conversation cv ON cv.id=m.conversation_id JOIN lead l ON l.id=cv.lead_id
   JOIN integration_connection c ON c.id=cv.connection_id WHERE m.id=${request.body.unknownMessageId} AND m.delivery_state='QUEUED' AND l.organization_id=${org} AND c.name='Synthetic attention connection'`)[0];
  if(!target)throw new HttpError(404,'SYNTHETIC_MESSAGE_NOT_FOUND');
  const first=(await db`SELECT d.message_id FROM background_job j JOIN outbound_delivery_job d ON d.job_id=j.id WHERE j.queue='messaging' AND j.kind='SEND_MESSAGE' AND j.status='QUEUED' ORDER BY j.run_after,j.created_at LIMIT 1`)[0];
  if(first?.message_id!==request.body.unknownMessageId)throw new HttpError(409,'OTHER_SYNTHETIC_SEND_QUEUED');
  await processOneMessagingJob(db,{sendText:async input=>{if(input.body!==target.body||input.externalSenderId!=='15551110000')throw new Error('Unexpected synthetic attention send');attentionSendCalls++;throw new ProviderSendError('UNKNOWN','SEND_OUTCOME_UNKNOWN');}});
 }
 if(request.body.failConversationId){
  if(!(await db`SELECT 1 FROM conversation cv JOIN lead l ON l.id=cv.lead_id WHERE cv.id=${request.body.failConversationId} AND l.organization_id=${org}`).length)throw new HttpError(404,'SYNTHETIC_CONVERSATION_NOT_FOUND');
  await db`CREATE TABLE IF NOT EXISTS e2e_attention_notification_failure(conversation_id uuid PRIMARY KEY REFERENCES conversation(id),enabled boolean NOT NULL)`;
  await db`INSERT INTO e2e_attention_notification_failure VALUES(${request.body.failConversationId},${request.body.fail??false}) ON CONFLICT(conversation_id) DO UPDATE SET enabled=excluded.enabled`;
  await db`CREATE OR REPLACE FUNCTION e2e_reject_attention_notice() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.action='IN_APP_NOTIFICATION_RECORDED' AND NEW.detail->>'eventType'='CONVERSATION_NEEDS_ATTENTION' AND EXISTS(SELECT 1 FROM e2e_attention_notification_failure WHERE conversation_id::text=NEW.target_id AND enabled) THEN RAISE EXCEPTION 'NeverExposeAttentionBrowserSecret';END IF;RETURN NEW;END $$`;
  await db`DROP TRIGGER IF EXISTS e2e_reject_attention_notice ON audit_log`;await db`CREATE TRIGGER e2e_reject_attention_notice BEFORE INSERT ON audit_log FOR EACH ROW EXECUTE FUNCTION e2e_reject_attention_notice()`;
 }
 return {processed:request.body.process?await processOneConversationAttentionNotification(db):false,providerCalls:attentionSendCalls};
});
app.post<{Body:{failTaskId?:string;fail?:boolean;process?:boolean}}>('/__test__/follow-up-notifications',{
 schema:{body:{type:'object',additionalProperties:false,properties:{failTaskId:{type:'string',format:'uuid'},fail:{type:'boolean'},process:{type:'boolean'}}}},
},async request=>{
 if(typeof request.headers.authorization!=='string'||!safeTokenEqual(request.headers.authorization,'Bearer '+testToken))throw new HttpError(403,'TEST_CONTROL_DENIED');
 if(request.body.failTaskId){
  if(!(await db`SELECT 1 FROM follow_up f JOIN lead l ON l.id=f.lead_id WHERE f.id=${request.body.failTaskId} AND l.organization_id=${org}`).length)throw new HttpError(404,'SYNTHETIC_TASK_NOT_FOUND');
  await db`CREATE TABLE IF NOT EXISTS e2e_follow_up_notification_failure(follow_up_id uuid PRIMARY KEY REFERENCES follow_up(id),enabled boolean NOT NULL)`;
  await db`INSERT INTO e2e_follow_up_notification_failure VALUES(${request.body.failTaskId},${request.body.fail??false}) ON CONFLICT(follow_up_id) DO UPDATE SET enabled=excluded.enabled`;
  await db`CREATE OR REPLACE FUNCTION e2e_reject_follow_up_notice() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
   IF NEW.action='IN_APP_NOTIFICATION_RECORDED' AND NEW.target_type='FOLLOW_UP' AND EXISTS(SELECT 1 FROM e2e_follow_up_notification_failure WHERE follow_up_id::text=NEW.target_id AND enabled) THEN RAISE EXCEPTION 'NeverExposeBrowserSQLSecret_123';END IF;RETURN NEW;END $$`;
  await db`DROP TRIGGER IF EXISTS e2e_reject_follow_up_notice ON audit_log`;
  await db`CREATE TRIGGER e2e_reject_follow_up_notice BEFORE INSERT ON audit_log FOR EACH ROW EXECUTE FUNCTION e2e_reject_follow_up_notice()`;
 }
 let processed=0;if(request.body.process)for(let n=0;n<25&&await processOneFollowUpNotification(db);n++)processed++;
 return {processed};
});
app.post('/__test__/ai-simulation',async(request)=>{
  if(typeof request.headers.authorization!=='string' || !safeTokenEqual(request.headers.authorization,'Bearer '+testToken))throw new HttpError(403,'TEST_CONTROL_DENIED');
  return { processed:await processOneAISimulation(db,{ retryDelaySeconds:0,adapters:aiInferenceAdapters }) };
});
app.post('/__test__/ai-copilot-summary',async(request)=>{
  if(typeof request.headers.authorization!=='string' || !safeTokenEqual(request.headers.authorization,'Bearer '+testToken))throw new HttpError(403,'TEST_CONTROL_DENIED');
  return { processed:await processOneAICopilotSummary(db,{ retryDelaySeconds:0,adapters:aiInferenceAdapters }) };
});
app.post('/__test__/ai-human-handoff',async(request)=>{
  if(typeof request.headers.authorization!=='string' || !safeTokenEqual(request.headers.authorization,'Bearer '+testToken))throw new HttpError(403,'TEST_CONTROL_DENIED');
  return { processed:await processOneAIHumanHandoff(db) };
});
app.post<{Body:{conversationId:string;kind:'QUALIFICATION'|'HANDOFF'|'SEND';offsetSeconds:number;failStep?:boolean}}>('/__test__/ai-local-action',{
 schema:{body:{type:'object',additionalProperties:false,required:['conversationId','kind','offsetSeconds'],properties:{conversationId:{type:'string',format:'uuid'},kind:{enum:['QUALIFICATION','HANDOFF','SEND']},offsetSeconds:{type:'integer',minimum:0,maximum:600},failStep:{type:'boolean'}}}},
},async request=>{
 if(typeof request.headers.authorization!=='string'||!safeTokenEqual(request.headers.authorization,'Bearer '+testToken))throw new HttpError(403,'TEST_CONTROL_DENIED');
 const target=(await db`SELECT cv.id FROM conversation cv JOIN lead l ON l.id=cv.lead_id WHERE cv.id=${request.body.conversationId} AND l.organization_id=${org} AND cv.connection_id=${connection}`)[0];
 if(!target)throw new HttpError(404,'SYNTHETIC_CONVERSATION_NOT_FOUND');
 // Isolated Browser DB only. Neither this clock nor failure control is imported by the product.
 await db`CREATE TABLE IF NOT EXISTS e2e_local_action_clock(singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton),offset_seconds integer NOT NULL)`;
 await db`INSERT INTO e2e_local_action_clock(offset_seconds) VALUES(${request.body.offsetSeconds}) ON CONFLICT(singleton) DO UPDATE SET offset_seconds=excluded.offset_seconds`;
 await db`CREATE OR REPLACE FUNCTION ai_local_action_now() RETURNS timestamptz LANGUAGE sql VOLATILE AS $$ SELECT clock_timestamp()+make_interval(secs=>COALESCE((SELECT offset_seconds FROM e2e_local_action_clock WHERE singleton),0)) $$`;
 await db`CREATE TABLE IF NOT EXISTS e2e_local_action_failure(conversation_id uuid NOT NULL,kind text NOT NULL,enabled boolean NOT NULL,PRIMARY KEY(conversation_id,kind))`;
 if(request.body.failStep!==undefined)await db`INSERT INTO e2e_local_action_failure VALUES(${target.id},${request.body.kind},${request.body.failStep}) ON CONFLICT(conversation_id,kind) DO UPDATE SET enabled=excluded.enabled`;
 await db`CREATE OR REPLACE FUNCTION e2e_reject_local_action_fixture() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
   IF TG_TABLE_NAME='lead_qualification_answer_history' THEN
     IF EXISTS(SELECT 1 FROM ai_customer_action a JOIN e2e_local_action_failure f ON f.conversation_id=a.conversation_id AND f.kind='QUALIFICATION' AND f.enabled WHERE a.id=(NEW.snapshot->>'ai_action_id')::uuid) THEN RAISE EXCEPTION 'NeverExposeBrowserSQLSecret_123';END IF;
   ELSIF TG_TABLE_NAME='audit_log' THEN
     IF NEW.action='AI_CUSTOMER_SEND_QUEUED' AND EXISTS(SELECT 1 FROM ai_customer_send_action a JOIN e2e_local_action_failure f ON f.conversation_id=a.conversation_id AND f.kind='SEND' AND f.enabled WHERE a.id::text=NEW.target_id) THEN RAISE EXCEPTION 'NeverExposeBrowserSQLSecret_123';END IF;
   ELSE
     IF EXISTS(SELECT 1 FROM ai_customer_handoff_action a JOIN e2e_local_action_failure f ON f.conversation_id=a.conversation_id AND f.kind='HANDOFF' AND f.enabled WHERE a.id=NEW.source_id) THEN RAISE EXCEPTION 'NeverExposeBrowserSQLSecret_123';END IF;
   END IF;RETURN NEW;END $$`;
 await db`DROP TRIGGER IF EXISTS e2e_reject_local_action ON lead_qualification_answer_history`;await db`DROP TRIGGER IF EXISTS e2e_reject_local_action ON notification_event`;
 await db`DROP TRIGGER IF EXISTS e2e_reject_local_action ON audit_log`;
 await db`CREATE TRIGGER e2e_reject_local_action BEFORE INSERT ON lead_qualification_answer_history FOR EACH ROW EXECUTE FUNCTION e2e_reject_local_action_fixture()`;
 await db`CREATE TRIGGER e2e_reject_local_action BEFORE INSERT ON notification_event FOR EACH ROW EXECUTE FUNCTION e2e_reject_local_action_fixture()`;
 await db`CREATE TRIGGER e2e_reject_local_action BEFORE INSERT ON audit_log FOR EACH ROW EXECUTE FUNCTION e2e_reject_local_action_fixture()`;
 return {configured:true};
});
app.post<{Body:{offsetSeconds:number;process?:boolean;failExpiry?:boolean}}>('/__test__/handoff-sla',{schema:{body:{type:'object',additionalProperties:false,required:['offsetSeconds'],properties:{offsetSeconds:{type:'integer',minimum:0,maximum:2592000},process:{type:'boolean'},failExpiry:{type:'boolean'}}}}},async request=>{
 if(typeof request.headers.authorization!=='string'||!safeTokenEqual(request.headers.authorization,'Bearer '+testToken))throw new HttpError(403,'TEST_CONTROL_DENIED');
 // Test server already requires an isolated reset-enabled DB; no production route or live time override.
 await db`CREATE TABLE IF NOT EXISTS e2e_sla_clock(singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton),offset_seconds integer NOT NULL)`;
 await db`INSERT INTO e2e_sla_clock(offset_seconds) VALUES(${request.body.offsetSeconds}) ON CONFLICT(singleton) DO UPDATE SET offset_seconds=excluded.offset_seconds`;
 await db`CREATE OR REPLACE FUNCTION ai_handoff_sla_now() RETURNS timestamptz LANGUAGE sql VOLATILE AS $$ SELECT clock_timestamp()+make_interval(secs=>COALESCE((SELECT offset_seconds FROM e2e_sla_clock WHERE singleton),0)) $$`;
 if(request.body.failExpiry!==undefined){
  await db`DROP TRIGGER IF EXISTS reject_sla_browser ON audit_log`;await db`DROP FUNCTION IF EXISTS reject_sla_browser_fixture()`;
  if(request.body.failExpiry){await db`CREATE FUNCTION reject_sla_browser_fixture() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.action='AI_HANDOFF_SLA_EXCEEDED' THEN RAISE EXCEPTION 'SYNTHETIC_BROWSER_SLA_FAILURE';END IF;RETURN NEW;END $$`;await db`CREATE TRIGGER reject_sla_browser BEFORE INSERT ON audit_log FOR EACH ROW EXECUTE FUNCTION reject_sla_browser_fixture()`;}
 }
 let processed=0;if(request.body.process)for(let n=0;n<30;n++){if(!await processOneHandoffSLATimer(db))break;processed++;}return {processed};
});
app.post('/__test__/ai-handoff-summary',async(request)=>{
  if(typeof request.headers.authorization!=='string' || !safeTokenEqual(request.headers.authorization,'Bearer '+testToken))throw new HttpError(403,'TEST_CONTROL_DENIED');
  return { processed:await processOneAIHandoffSummary(db,{ retryDelaySeconds:0,adapters:aiInferenceAdapters }) };
});
app.post('/__test__/ai-qualification-action',async(request)=>{
  if(typeof request.headers.authorization!=='string' || !safeTokenEqual(request.headers.authorization,'Bearer '+testToken))throw new HttpError(403,'TEST_CONTROL_DENIED');
  return { processed:await processOneAIQualificationAction(db) };
});
app.post<{Body:{campaignId:string;enabled:boolean}}>('/__test__/ai-initial-intake',{
  schema:{body:{type:'object',additionalProperties:false,required:['campaignId','enabled'],properties:{campaignId:{type:'string',format:'uuid'},enabled:{type:'boolean'}}}},
},async request=>{
  if(typeof request.headers.authorization!=='string'||!safeTokenEqual(request.headers.authorization,'Bearer '+testToken))throw new HttpError(403,'TEST_CONTROL_DENIED');
  // Isolated synthetic fixture only. The production readiness/activation gate stays closed.
  const changed=await db`UPDATE campaign SET ai_config=jsonb_build_object('enabled',${request.body.enabled}),messaging_config='{"enabled":true}'
    WHERE id=${request.body.campaignId} AND organization_id=${org} AND branch_id=${branch} RETURNING id`;
  if(!changed.length)throw new HttpError(404,'SYNTHETIC_CAMPAIGN_NOT_FOUND');return {configured:true};
});
app.post<{Body:{dispatch?:boolean;managed?:boolean}}>('/__test__/ai-customer-send',async(request)=>{
  if(typeof request.headers.authorization!=='string' || !safeTokenEqual(request.headers.authorization,'Bearer '+testToken))throw new HttpError(403,'TEST_CONTROL_DENIED');
  const options=request.body?.managed ? {aiRuntime:managedBrowserRuntime} : {syntheticAI:true as const};
  return {processed:request.body?.dispatch ? await processOneMessagingJob(db,{...metaWhatsAppSendAdapter},options) : await processOneAICustomerSend(db)};
});
app.post<{Body:{managed?:boolean}}>('/__test__/ai-initial-process',async request=>{
 if(typeof request.headers.authorization!=='string'||!safeTokenEqual(request.headers.authorization,'Bearer '+testToken))throw new HttpError(403,'TEST_CONTROL_DENIED');
 return {processed:await processOneAIInitialContact(db,request.body?.managed?managedBrowserRuntime:undefined)};
});
app.post<{Body:{leadId:string;fail:boolean}}>('/__test__/ai-initial-local-failure',{schema:{
 body:{type:'object',required:['leadId','fail'],additionalProperties:false,properties:{
  leadId:{type:'string',format:'uuid'},fail:{type:'boolean'},
 }},
}},async request=>{
 if(typeof request.headers.authorization!=='string'||!safeTokenEqual(request.headers.authorization,'Bearer '+testToken))throw new HttpError(403,'TEST_CONTROL_DENIED');
 const {leadId,fail}=request.body;
 const [lead]=await db`SELECT l.id FROM lead l JOIN lead_intake_receipt i ON i.lead_id=l.id
    JOIN ai_initial_admission a ON a.receipt_id=i.id WHERE l.id=${leadId} AND l.organization_id=${org}`;
 if(!lead)throw new HttpError(404,'SYNTHETIC_INITIAL_JOB_NOT_FOUND');
 await db.begin(async tx=>{
  await tx`CREATE TABLE IF NOT EXISTS e2e_initial_failure(lead_id uuid PRIMARY KEY REFERENCES lead(id))`;
  await tx`CREATE OR REPLACE FUNCTION e2e_reject_initial_failure() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
    IF NEW.action='AI_INITIAL_CONTACT_APPLIED' AND EXISTS(SELECT 1 FROM e2e_initial_failure f WHERE f.lead_id::text=NEW.target_id) THEN
     RAISE EXCEPTION 'Synthetic initial local-processing failure';
    END IF; RETURN NEW; END $$`;
  await tx`DROP TRIGGER IF EXISTS e2e_reject_initial_failure ON audit_log`;
  await tx`CREATE TRIGGER e2e_reject_initial_failure BEFORE INSERT ON audit_log FOR EACH ROW EXECUTE FUNCTION e2e_reject_initial_failure()`;
  if(fail)await tx`INSERT INTO e2e_initial_failure VALUES(${leadId}) ON CONFLICT DO NOTHING`;
  else await tx`DELETE FROM e2e_initial_failure WHERE lead_id=${leadId}`;
 });
 return {ok:true};
});
app.post('/__test__/ai-followup-process',async request=>{
 if(typeof request.headers.authorization!=='string'||!safeTokenEqual(request.headers.authorization,'Bearer '+testToken))throw new HttpError(403,'TEST_CONTROL_DENIED');
 const due=await processOneAIFollowupSchedule(db);
 return {due,queued:await processOneAIFollowupSend(db),finalized:await processOneAIFollowupFinalization(db)};
});
app.post<{ Body:{ conversationId:string;enable?:boolean;process?:boolean;messaging?:boolean } }>('/__test__/ai-customer-proposal',{ schema:{ body:{ type:'object',additionalProperties:false,required:['conversationId'],properties:{ conversationId:{ type:'string',format:'uuid' },enable:{ type:'boolean' },process:{ type:'boolean' },messaging:{type:'boolean'} } } } },async(request)=>{
  if(typeof request.headers.authorization!=='string' || !safeTokenEqual(request.headers.authorization,'Bearer '+testToken))throw new HttpError(403,'TEST_CONTROL_DENIED');
  const target=(await db`SELECT l.campaign_id FROM conversation cv JOIN lead l ON l.id=cv.lead_id WHERE cv.id=${request.body.conversationId} AND l.organization_id=${org}
    AND cv.connection_id IN (${connection},${acceptanceMessagingConnection})`)[0];
  if(!target)throw new HttpError(404,'SYNTHETIC_CONVERSATION_NOT_FOUND');
  // Explicit isolated fixture only; no production readiness, activation or live transport switch.
  if(request.body.enable)await db`UPDATE campaign SET ai_config=jsonb_set(ai_config,'{enabled}','true') WHERE id=${target.campaign_id}`;
  if(request.body.messaging)await db`UPDATE campaign SET messaging_config='{"enabled":true}' WHERE id=${target.campaign_id}`;
  return { processed:request.body.process ? await processOneAICustomerProposal(db,{ adapters:aiInferenceAdapters,retryDelaySeconds:0 }) : false };
});
app.post<{ Body:{ conversationId?:string;leadId?:string;body:string;aiControl?:boolean;returningAd?:boolean } }>('/__test__/ai-customer-inbound',{ schema:{ body:{ type:'object',additionalProperties:false,required:['body'],
  oneOf:[{required:['conversationId']},{required:['leadId']}],properties:{ conversationId:{ type:'string',format:'uuid' },leadId:{type:'string',format:'uuid'},
  body:{ type:'string',minLength:1,maxLength:2000 },aiControl:{ type:'boolean' },returningAd:{type:'boolean'} } } } },async(request)=>{
  if(typeof request.headers.authorization!=='string' || !safeTokenEqual(request.headers.authorization,'Bearer '+testToken))throw new HttpError(403,'TEST_CONTROL_DENIED');
  const row=request.body.leadId ? (await db`SELECT NULL::uuid AS id,ic.id AS connection_id,ct.phone_normalized AS participant_ref,
    s.external_sender_id,ic.config,l.branch_id,l.campaign_id,l.lifecycle
    FROM lead l JOIN contact ct ON ct.id=l.contact_id JOIN campaign ca ON ca.id=l.campaign_id
    JOIN messaging_sender s ON s.id=ca.sender_override_id JOIN integration_connection ic ON ic.id=s.connection_id
    WHERE l.id=${request.body.leadId} AND l.organization_id=${org} AND l.lifecycle='CLOSED' AND ct.phone_normalized IS NOT NULL
      AND ic.id=${intakeMessagingConnection} AND ${Boolean(request.body.returningAd)} AND ${!request.body.aiControl}
      AND NOT EXISTS(SELECT 1 FROM conversation cv WHERE cv.lead_id=l.id)`)[0]
    : (await db`SELECT cv.id,cv.connection_id,cv.participant_ref,s.external_sender_id,ic.config,l.branch_id,l.campaign_id,l.lifecycle
    FROM conversation cv JOIN lead l ON l.id=cv.lead_id JOIN messaging_sender s ON s.id=cv.sender_id JOIN integration_connection ic ON ic.id=cv.connection_id
    WHERE cv.id=${request.body.conversationId??null} AND l.organization_id=${org}
      AND (cv.connection_id=${connection} OR (cv.connection_id IN (${intakeMessagingConnection},${acceptanceMessagingConnection}) AND ${!request.body.aiControl}))`)[0];
  if(!row)throw new HttpError(404,'SYNTHETIC_CONVERSATION_NOT_FOUND');
  // Isolated synthetic fixture only. Production activation remains blocked until the runtime/tools exist.
  if(request.body.aiControl)await db`UPDATE conversation SET controller_type='AI',controller_user_id=NULL,state='AI_ACTIVE',needs_attention_reason=NULL WHERE id=${row.id}`;
  let referral: {source_type:string;source_id:string}|undefined;
  if(request.body.returningAd){
    if(row.connection_id!==intakeMessagingConnection||row.lifecycle!=='CLOSED'||request.body.aiControl)
      throw new HttpError(409,'SYNTHETIC_CLOSED_INTAKE_REQUIRED');
    const adId=request.body.leadId?'59418207017':'59418207015';
    // Isolated historical campaign evidence for the returning-contact browser journey.
    await db.begin(async tx=>{
      const [historical]=await tx`INSERT INTO lead(organization_id,branch_id,campaign_id,source_kind,lifecycle)
        VALUES(${org},${row.branch_id},${row.campaign_id},'META','ARCHIVED') RETURNING id`;
      await tx`INSERT INTO source_submission(organization_id,branch_id,campaign_id,lead_id,source_kind,state,raw_payload)
        VALUES(${org},${row.branch_id},${row.campaign_id},${historical!.id},'META','PROCESSED',${tx.json({lead:{ad_id:adId}})})`;
    });
    referral={source_type:'ad',source_id:adId};
  }
  const raw=JSON.stringify({ object:'whatsapp_business_account',entry:[{ id:row.config.wabaId,changes:[{ field:'messages',value:{ messaging_product:'whatsapp',metadata:{ phone_number_id:row.external_sender_id },messages:[{ id:'wamid.synthetic-ai-'+randomBytes(12).toString('hex'),from:row.participant_ref.slice(1),timestamp:String(Math.floor(Date.now()/1000)),type:'text',text:{ body:request.body.body },referral }] } }] }] });
  const appSecret=row.connection_id===acceptanceMessagingConnection?acceptanceMessaging.appSecret:
    row.connection_id===intakeMessagingConnection?intakeMessagingAppSecret:'test-customer-ai-e2e-secret';
  const received=await app.inject({ method:'POST',url:'/api/webhooks/messaging/meta/'+row.connection_id,payload:raw,headers:{ 'content-type':'application/json','x-hub-signature-256':'sha256='+createHmac('sha256',appSecret).update(raw).digest('hex') } });
  if(received.statusCode!==200)throw new HttpError(500,'SYNTHETIC_CUSTOMER_WEBHOOK_FAILED');
  return { processed:await processOneInboundEvent(db) };
});
app.post<{ Body:{ conversationId:string;body:string } }>('/__test__/ai-copilot-inbound',{ schema:{ body:{ type:'object',additionalProperties:false,required:['conversationId','body'],properties:{ conversationId:{ type:'string',format:'uuid' },body:{ type:'string',minLength:1,maxLength:2000 } } } } },async(request)=>{
  if(typeof request.headers.authorization!=='string' || !safeTokenEqual(request.headers.authorization,'Bearer '+testToken))throw new HttpError(403,'TEST_CONTROL_DENIED');
  const row=(await db`SELECT cv.id,cv.connection_id,cv.sender_id FROM conversation cv JOIN lead l ON l.id=cv.lead_id WHERE cv.id=${request.body.conversationId} AND l.organization_id=${org}`)[0];if(!row)throw new HttpError(404,'SYNTHETIC_CONVERSATION_NOT_FOUND');
  await db`INSERT INTO conversation_message(conversation_id,connection_id,sender_id,direction,author_type,body,provider_message_id,delivery_state,received_at) VALUES (${row.id},${row.connection_id},${row.sender_id},'INBOUND','CUSTOMER',${request.body.body},${'synthetic-copilot-'+randomBytes(12).toString('hex')},'RECEIVED',clock_timestamp())`;
  return { stored:true };
});
app.get<{ Params:{ name:string } }>('/assets/:name',async (request,reply)=> {
  if (!/^[A-Za-z0-9_.-]+\.(js|css|woff2)$/.test(request.params.name)) throw new HttpError(404,'ASSET_NOT_FOUND');
  const type = request.params.name.endsWith('.js') ? 'text/javascript' : request.params.name.endsWith('.woff2') ? 'font/woff2' : 'text/css';
  return reply.type(type).send(await readFile(resolve('dist-web/assets',request.params.name)));
});
app.post<{ Body:{ processKnowledgeAsset?:boolean;rejectKnowledgeAsset?:boolean;process?:boolean; mode?:'accept'|'reject'|'unknown'; dnc?:boolean; assigned?:'agent'|'second'; approveTemplates?:boolean;replyTo?:string;replyIndex?:number;processSample?:boolean;rejectSample?:boolean;sourceFailure?:boolean;sourceSubscriptionFailure?:boolean;sourceNotification?:string;retrieveSource?:boolean;sourceRetrievalFailure?:boolean;historicalPreview?:boolean;historicalImport?:boolean;historicalFailure?:boolean;sourceReferenceFixture?:boolean;sourceReferral?:'KNOWN'|'UNKNOWN'|'INVALID';paymentFailure?:boolean;paymentChargesEnabled?:boolean;paymentCurrencies?:string[];paymentDispatch?:boolean;paymentReceipts?:boolean;paymentIndependentReads?:boolean;bankSettlements?:boolean;paymentPaid?:string;paymentReceiptAuthFailure?:boolean;paypalApprove?:string;paypalCapture?:boolean;paypalPending?:string;paypalComplete?:string;paypalReadFailure?:boolean;almaLoseResponse?:boolean;almaReadFailure?:boolean;almaCaptured?:string } }>(
  '/__test__/control', { schema: { body:{ type:'object',additionalProperties:false,properties: {
    processKnowledgeAsset:{ type:'boolean' },rejectKnowledgeAsset:{ type:'boolean' },process:{ type:'boolean' },mode:{ type:'string',enum:['accept','reject','unknown'] },
    dnc:{ type:'boolean' },assigned:{ type:'string',enum:['agent','second'] },
    approveTemplates:{ type:'boolean' },
    processSample:{ type:'boolean' },rejectSample:{ type:'boolean' },
    sourceFailure:{ type:'boolean' },
    sourceSubscriptionFailure:{ type:'boolean' },sourceNotification:{ type:'string',format:'uuid' },
    retrieveSource:{ type:'boolean' },sourceRetrievalFailure:{ type:'boolean' },evaluateSource:{ type:'boolean' },intakeSource:{ type:'boolean' },prepareSourceMatchFixture:{ type:'boolean' },
    historicalPreview:{ type:'boolean' },historicalImport:{ type:'boolean' },historicalFailure:{ type:'boolean' },
    sourceReferenceFixture:{ type:'boolean' },sourceReferral:{ type:'string',enum:['KNOWN','UNKNOWN','INVALID'] },
    paymentFailure:{ type:'boolean' },paymentCurrencies:{ type:'array',items:{ enum:['USD','EUR'] },minItems:1,maxItems:2,uniqueItems:true },
    paymentChargesEnabled:{ type:'boolean' },paymentDispatch:{ type:'boolean' },paymentReceipts:{ type:'boolean' },paymentIndependentReads:{ type:'boolean' },bankSettlements:{ type:'boolean' },paymentPaid:{ type:'string',format:'uuid' },paymentReceiptAuthFailure:{ type:'boolean' },
    almaLoseResponse:{ type:'boolean' },almaReadFailure:{ type:'boolean' },almaCaptured:{ type:'string',format:'uuid' },paypalReadFailure:{ type:'boolean' },paypalApprove:{ type:'string',format:'uuid' },paypalCapture:{ type:'boolean' },paypalPending:{ type:'string',format:'uuid' },paypalComplete:{ type:'string',format:'uuid' },
    replyTo:{ type:'string',format:'uuid' },replyIndex:{ type:'integer',minimum:0,maximum:2 },
  } } } },async (request)=> {
    const header = request.headers.authorization;
    if (typeof header !== 'string' || !safeTokenEqual(header,'Bearer '+testToken)) throw new HttpError(403,'TEST_CONTROL_DENIED');
    if(request.body.processKnowledgeAsset)await processOneKnowledgeAsset(db,{ storage,scanner:{ scan:async()=>({ clean:!request.body.rejectKnowledgeAsset,version:'BrowserFakeScanner/test-only' }) } });
    if (request.body.mode) mode=request.body.mode;
    if(typeof request.body.paymentFailure==='boolean')paymentFailure=request.body.paymentFailure;
    if(typeof request.body.paymentChargesEnabled==='boolean')paymentChargesEnabled=request.body.paymentChargesEnabled;
    if(request.body.paymentCurrencies)paymentCurrencies=request.body.paymentCurrencies;
    if(typeof request.body.paymentReceiptAuthFailure==='boolean')paymentReceiptAuthFailure=request.body.paymentReceiptAuthFailure;
    if(typeof request.body.paypalReadFailure==='boolean')paypalTransport.setReadFailure(request.body.paypalReadFailure);
    if(request.body.paypalApprove)paypalTransport.orders.get(request.body.paypalApprove)!.status='APPROVED';
    if(request.body.paypalPending)paypalTransport.orders.get(request.body.paypalPending)!.captureStatus='PENDING';
    if(request.body.paypalComplete)paypalTransport.orders.get(request.body.paypalComplete)!.captureStatus='COMPLETED';
    if(request.body.paypalCapture)await processOnePaymentCapture(db);
    if(typeof request.body.almaLoseResponse==='boolean')almaLoseResponse=request.body.almaLoseResponse;
    if(typeof request.body.almaReadFailure==='boolean')almaReadFailure=request.body.almaReadFailure;
    if(request.body.almaCaptured) { const p=almaPayments.get('payment_'+request.body.almaCaptured.replaceAll('-',''));if(!p)throw new HttpError(400,'TEST_PAYMENT_NOT_ISSUED');p.captured=true; }
    if(request.body.paymentDispatch)await processOnePaymentDispatch(db,{ STRIPE:checkoutAdapter,PAYPAL:paymentCheckoutAdapters.PAYPAL!,ALMA:paymentCheckoutAdapters.ALMA! });
    if(request.body.paymentPaid) {
      const id=request.body.paymentPaid;const snapshot=paymentSessions.get(id);if(!snapshot)throw new HttpError(400,'TEST_PAYMENT_NOT_ISSUED');
      snapshot.status='COMPLETE';snapshot.paymentStatus='PAID';snapshot.url=null;snapshot.paymentRef='pi_'+id.replaceAll('-','');
      const w=(await db`SELECT w.* FROM payment_webhook w JOIN payment_link_intent i ON i.webhook_id=w.id WHERE i.id=${id}`)[0]!;
      const signingSecret=openOpaque('payment-webhook:'+w.id,{ ciphertext:w.ciphertext,nonce:w.nonce,authTag:w.auth_tag,keyVersion:w.key_version });
      const payload=JSON.stringify({ id:'evt_'+randomBytes(16).toString('hex'),object:'event',type:'checkout.session.completed',livemode:false,
        created:Math.floor(Date.now()/1000),data:{ object:{ id:snapshot.sessionId,object:'checkout.session',metadata:{ platform_intent_id:id } } } });
      const now=Math.floor(Date.now()/1000);const response=await app.inject({ method:'POST',url:new URL(w.callback_url).pathname,payload,headers:{ 'content-type':'application/json',
        'stripe-signature':`t=${now},v1=${createHmac('sha256',signingSecret).update(now+'.').update(payload).digest('hex')}` } });
      if(response.statusCode!==200)throw new HttpError(500,'TEST_PAYMENT_RECEIPT_FAILED');
    }
    if(request.body.paymentReceipts)for(let n=0;n<25 && await processOnePaymentReceipt(db,{ STRIPE:checkoutAdapter,PAYPAL:paymentCheckoutAdapters.PAYPAL! });n++) { /* bounded test drain */ }
    if(request.body.bankSettlements)for(let n=0;n<25 && await processOneBankSettlement(db);n++) { /* bounded test-only signed bank reconciliation */ }
    if(request.body.paymentIndependentReads)for(let n=0;n<25 && await processOneIndependentPaymentRead(db);n++) { /* bounded test-only read drain; no financial POST */ }
    if (typeof request.body.sourceFailure==='boolean') sourceFailure=request.body.sourceFailure;
    if (typeof request.body.sourceSubscriptionFailure==='boolean') sourceSubscriptionFailure=request.body.sourceSubscriptionFailure;
    if (typeof request.body.sourceRetrievalFailure==='boolean') sourceRetrievalFailure=request.body.sourceRetrievalFailure;
    if (request.body.sourceNotification) {
      const raw=JSON.stringify({ object:'page',entry:[{ id:'100001',time:1700000000,changes:[{ field:'leadgen',value:{ page_id:'100001',form_id:'200001',leadgen_id:'300001',created_time:1699999999 } }] }] });
      const received=await app.inject({ method:'POST',url:'/api/webhooks/sources/meta/'+request.body.sourceNotification,payload:raw,
        headers:{ 'content-type':'application/json','x-hub-signature-256':'sha256='+createHmac('sha256','synthetic-browser-webhook-secret').update(raw).digest('hex') } });
      if (received.statusCode!==200) throw new HttpError(500,'TEST_SOURCE_NOTIFICATION_FAILED');
    }
    if (request.body.retrieveSource) await processOneSourceRetrieval(db,{ retrieve:async(input)=> {
      sourceRetrievalCalls++;if (sourceRetrievalFailure) throw new Error('synthetic-browser-source-private-error');
      if(input.leadId==='380247')return { id:input.leadId,form_id:input.formId,created_time:new Date().toISOString(),campaign_id:'555',
        field_data:[{name:'full_name',values:['Browser Meta acceptance customer']},{name:'phone',values:['+15556668047']},{name:'interest',values:['7']}] };
      return { id:input.leadId,form_id:input.formId,created_time:'2023-11-14T22:13:19+0000',ad_id:'500001',adset_id:'400001',campaign_id:'555',
        field_data:[{ name:'full_name',values:['<img src=x onerror=alert(1)> Browser source customer'] },{ name:'phone',values:['+15550008888'] },{ name:'interest',values:['12.5'] }] };
    } });
    if ((request.body as { evaluateSource?:boolean }).evaluateSource) await processOneSourceEvaluation(db);
    if ((request.body as { prepareSourceMatchFixture?:boolean }).prepareSourceMatchFixture) {
      // Legacy duplicate identities are deliberate test fixtures. Campaign activation uses the public UI/API.
      for (const name of ['Browser match A','Browser match B']) {
        const [candidate]=await db`INSERT INTO contact (organization_id,name,phone,phone_normalized)
          VALUES (${org},${name},'+15550008888','+15550008888') RETURNING id`;
        await db`INSERT INTO lead (organization_id,branch_id,campaign_id,contact_id,source_kind)
          VALUES (${org},${branch},${sourceCampaign},${candidate!.id},'MANUAL')`;
      }
    }
    if ((request.body as { intakeSource?:boolean }).intakeSource) await processOneSourceIntake(db);
    if (request.body.historicalPreview) await processOneHistoricalPreview(db,{ page:async(input)=> {
      if (request.body.historicalFailure) throw new SourceProviderError('SOURCE_RESPONSE_INVALID');
      const ids=input.after ? ['300001','300002'] : ['300001'];
      return { data:ids.map((id)=>({ id,form_id:input.formId,created_time:'2023-11-14T22:13:19+0000',campaign_id:'555',
        field_data:[{ name:'full_name',values:['<img src=x onerror=alert(1)> Historical customer'] },{ name:'phone',values:['+15550009999'] },{ name:'interest',values:['12.5'] }] })),
        ...(!input.after ? { paging:{ next:'ignored',cursors:{ after:'browser-next' } } } : {}) };
    } });
    if (request.body.historicalImport) await processOneHistoricalImport(db);
    if (request.body.sourceReferenceFixture) {
      const target=(await db`SELECT l.id,l.contact_id FROM lead l JOIN contact c ON c.id=l.contact_id
        WHERE l.campaign_id=${sourceCampaign} AND c.phone_normalized='+15550009999'
          AND EXISTS (SELECT 1 FROM source_submission s WHERE s.lead_id=l.id AND s.state='PROCESSED')`)[0];
      if (!target) throw new HttpError(500,'TEST_SOURCE_INTAKE_REQUIRED');
      // Deliberate competing Campaign, same Contact/sender, existing active conversation.
      const competing=(await db`INSERT INTO lead(organization_id,branch_id,campaign_id,contact_id,source_kind)
        VALUES (${org},${branch},${mediaCampaign},${target.contact_id},'MANUAL') RETURNING id`)[0]!;
      await db`INSERT INTO conversation(lead_id,connection_id,sender_id,channel,participant_ref,controller_type,state,needs_attention_reason)
        VALUES (${competing.id},${mediaConnection},${mediaSender},'WHATSAPP','+15550009999','NONE','WAITING_FOR_HUMAN','NO_HUMAN_CONTROLLER')`;
    }
    if (request.body.sourceReferral) {
      const state=request.body.sourceReferral;
      const raw=JSON.stringify({ object:'whatsapp_business_account',entry:[{ id:'987654321',changes:[{ field:'messages',value:{ messaging_product:'whatsapp',
        metadata:{ phone_number_id:'15550005555' },messages:[{ id:'wamid.browser-source-'+state,from:'15550009999',
          timestamp:'1791200000',type:'text',text:{ body:'Browser source referral '+state },
          referral:{ source_type:'ad',source_id:state==='KNOWN' ? '500001' : '999999',
            headline:state==='INVALID' ? {} : '<img src=x onerror="window.__referralXss=true"> Ad caption',body:'Literal source description',
            source_url:'http://127.0.0.1/never-fetch' } }] } }] }] });
      const response=await app.inject({ method:'POST',url:`/api/webhooks/messaging/meta/${mediaConnection}`,payload:raw,
        headers:{ 'content-type':'application/json','x-hub-signature-256':'sha256='+createHmac('sha256','test-only-e2e-secret').update(raw).digest('hex') } });
      if (response.statusCode!==200) throw new HttpError(500,'TEST_SOURCE_REFERENCE_WEBHOOK_FAILED');
      await processOneInboundEvent(db);
    }
    if (request.body.approveTemplates) for (const template of [...templates,...acceptanceTemplates]) template.status='APPROVED';
    if (typeof request.body.dnc === 'boolean')
      await db`UPDATE messaging_consent SET do_not_contact=${request.body.dnc} WHERE contact_id=${contact}`;
    if (request.body.assigned) await db`UPDATE lead SET assigned_agent_id=${users[request.body.assigned]!} WHERE id=${lead}`;
    const send=async()=> {
      providerCalls++;
      if (mode === 'reject') throw new ProviderSendError('REJECTED','PROVIDER_SEND_REJECTED');
      if (mode === 'unknown') throw new ProviderSendError('UNKNOWN','SEND_OUTCOME_UNKNOWN');
      return { providerMessageId:'wamid.browser-'+providerCalls };
    };
    if (request.body.process) await processOneMessagingJob(db,{ sendText:send,sendMedia:send,sendTemplate:send,
      uploadMedia:async()=> { mediaUploads++;return { providerMediaId:'12345' }; } },{ mediaStorage:storage });
    if (request.body.processSample) await processOneTemplateSample(db,{ storage,
      scanner:{ scan:async()=>({ clean:true,version:'BrowserFakeScanner/test-only' }) },adapter:{ upload:async()=> {
        sampleUploads++;if (request.body.rejectSample) throw new MediaError('SAMPLE_PROVIDER_AUTH_FAILED');
        return { handle:'2:synthetic:browser-private-sample-handle' };
      } } });
    if (request.body.replyTo) {
      const source=(await db`SELECT id,provider_message_id,template_snapshot FROM conversation_message
        WHERE id=${request.body.replyTo} AND conversation_id=${mediaCv} AND direction='OUTBOUND'`)[0];
      const index=request.body.replyIndex ?? 0;const button=source?.template_snapshot?.components.find((part:{ type:string })=>part.type==='BUTTONS')?.buttons[index];
      const payload=source?.template_snapshot?.quickReplyPayloads?.[index];
      if (!source?.provider_message_id || !payload || button?.type!=='QUICK_REPLY') throw new HttpError(400,'TEST_REPLY_SOURCE_INVALID');
      const raw=JSON.stringify({ object:'whatsapp_business_account',entry:[{ id:'987654321',changes:[{ field:'messages',value:{ messaging_product:'whatsapp',
        metadata:{ phone_number_id:'15550005555' },messages:[{ id:`wamid.browser-reply-${source.id}-${index}`,from:'15550004444',
          timestamp:String(Math.floor(Date.now()/1000)),type:'button',button:{ text:button.text,payload },context:{ id:source.provider_message_id } }] } }] }] });
      const received=await app.inject({ method:'POST',url:`/api/webhooks/messaging/meta/${mediaConnection}`,payload:raw,
        headers:{ 'content-type':'application/json','x-hub-signature-256':'sha256='+createHmac('sha256','test-only-e2e-secret').update(raw).digest('hex') } });
      if (received.statusCode!==200) throw new HttpError(500,'TEST_REPLY_WEBHOOK_FAILED');
      await processOneInboundEvent(db);
    }
    const messages = await db`SELECT id,body,delivery_state,message_kind,conversation_id FROM conversation_message WHERE direction='OUTBOUND' ORDER BY created_at,id`;
    const recoveries = (await db`SELECT count(*)::integer AS n FROM outbound_message_recovery`)[0]!.n;
    const replies=await db`SELECT id,body,reply_to_message_id,reply_button_index FROM conversation_message WHERE conversation_id=${mediaCv} AND reply_to_message_id IS NOT NULL`;
    const sourceSubmissions=(await db`SELECT count(*)::integer AS n FROM source_submission WHERE source_kind='META'`)[0]!.n;
    const sourceReferenceEvents=await db`SELECT id,state,failure_code,lead_id,conversation_id,payload->'message'->>'id' AS provider_id
      FROM integration_event WHERE connection_id=${mediaConnection} AND payload->'message'->>'id' LIKE 'wamid.browser-source-%'`;
    return { providerCalls,mediaUploads,sampleUploads,sourceCatalogCalls,sourceRetrievalCalls,sourceSubmissions,messages,recoveries,replies,sourceReferenceEvents,paymentCalls,almaWrites };
  });
await mkdir(resolve('.local/e2e'),{ recursive:true });
await writeFile(resolve('.local/e2e/fixture.json'),JSON.stringify({ password,testToken,leadId:lead,conversationId:cv,untrusted,mediaLeadId:mediaLead,mediaConversationId:mediaCv,sourceCampaignId:sourceCampaign,noContactLeadId:noContactLead }),{ mode:0o600 });
app.post('/__test__/stop',async(request,reply)=> {
  const header=request.headers.authorization;
  if (typeof header !== 'string' || !safeTokenEqual(header,'Bearer '+testToken)) throw new HttpError(403,'TEST_CONTROL_DENIED');
  reply.send({ stopping:true });
  setImmediate(()=> { void app.close().then(()=>db.end()).then(()=>rm(mediaRoot,{ recursive:true,force:true })); });
  return reply;
});
await app.listen({ host:'127.0.0.1',port:4100 });
for (const signal of ['SIGINT','SIGTERM'] as const) process.on(signal,async()=> { await app.close(); await db.end(); });
