import { parseStripePaymentReceipt } from './webhook.js';
import type { PaymentReceiptAdapter,PaymentReceiptKind } from './receipt-provider.js';
const kinds=new Map<string,PaymentReceiptKind>([['checkout.session.completed','RESOURCE_UPDATED'],
  ['checkout.session.async_payment_succeeded','RESOURCE_UPDATED'],['checkout.session.async_payment_failed','PAYMENT_FAILED'],['checkout.session.expired','RESOURCE_UPDATED']]);
export const stripeReceiptAdapter:PaymentReceiptAdapter={
  readDelayed(type,snapshot) {
    // Completion may legitimately await asynchronous settlement. An OPEN session cannot yet prove completion.
    if(snapshot.paymentStatus==='PAID')return false;
    switch(type) {
      case 'checkout.session.async_payment_succeeded':return true;
      case 'checkout.session.expired':return snapshot.status!=='EXPIRED';
      case 'checkout.session.completed':
      case 'checkout.session.async_payment_failed':return snapshot.status==='OPEN';
      default:return false;
    }
  },
  decode(raw,mode) {
  const e=parseStripePaymentReceipt(raw,mode);const kind=kinds.get(e.type) ?? 'UNSUPPORTED';
  const object=JSON.parse(e.raw).data.object;const candidate=object.metadata?.platform_intent_id;
  const intentHint=kind!=='UNSUPPORTED' && typeof candidate==='string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(candidate) ? candidate : null;
  return { schemaVersion:1,profileId:'stripe-v1-checkout',externalId:e.externalId,eventType:e.type,mode:e.mode,resourceId:e.objectId,
    resourceType:e.objectType,kind,resourceKind:kind==='UNSUPPORTED' ? 'UNSUPPORTED' : 'HOSTED_CHECKOUT',intentHint };
} };
