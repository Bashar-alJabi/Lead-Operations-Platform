import { createHash,createHmac,timingSafeEqual } from 'node:crypto';
import type postgres from 'postgres';
import { HttpError } from '../security.js';

export function sourceSecretEqual(actual:string,expected:string):boolean {
  const a=Buffer.from(actual);const b=Buffer.from(expected);return a.length===b.length && timingSafeEqual(a,b);
}
export function verifySourceSignature(raw:Buffer,signature:unknown,secret:string):void {
  if (typeof signature!=='string' || !/^sha256=[a-fA-F0-9]{64}$/.test(signature)) throw new HttpError(403,'SOURCE_WEBHOOK_SIGNATURE_INVALID');
  const expected=createHmac('sha256',secret).update(raw).digest();
  if (!timingSafeEqual(Buffer.from(signature.slice(7),'hex'),expected)) throw new HttpError(403,'SOURCE_WEBHOOK_SIGNATURE_INVALID');
}
type Json=Record<string,unknown>;
const isObject=(value:unknown):value is Json=>!!value && typeof value==='object' && !Array.isArray(value);
// Numeric identifiers in JSON can already have lost precision. Never coerce them.
const identity=(value:unknown):string|null=>typeof value==='string' && /^\d{1,30}$/.test(value) ? value : null;
const epoch=(value:unknown):number|null=>Number.isSafeInteger(value) && (value as number)>=946684800 && (value as number)<=4102444800 ? value as number : null;

export const sourceWebhookBodyLimit=3*1024*1024;
export type SourceNotification={ pageId:string;formId:string;leadId:string;createdAt:string;raw:Json;itemHash:string };
export type SourceExceptionReason='SOURCE_PAGE_UNKNOWN'|'SOURCE_ITEM_INVALID'|'SOURCE_IDENTITY_CONFLICT'|'SOURCE_FIELD_UNSUPPORTED';
export type SourceException={ reason:SourceExceptionReason;pageId:string|null;formId:string|null;leadId:string|null;
  createdAt:string|null;raw:Json;itemHash:string };
// One unusable item never refuses the items beside it. It is returned as an exception for review.
export function parseSourceWebhook(body:unknown):{ events:SourceNotification[];exceptions:SourceException[] } {
  if (!isObject(body) || body.object!=='page' || !Array.isArray(body.entry) || !body.entry.length || body.entry.length>1000)
    throw new HttpError(400,'SOURCE_WEBHOOK_PAYLOAD_INVALID');
  const events:SourceNotification[]=[];const exceptions:SourceException[]=[];const seen=new Set<string>();
  const add=(pageId:string|null,time:unknown,change:unknown)=> {
    if (seen.size>=1000) throw new HttpError(400,'SOURCE_WEBHOOK_PAYLOAD_TOO_LARGE');
    const encoded=JSON.stringify([pageId,change]);const itemHash=createHash('sha256').update(encoded).digest('hex');
    if (seen.has(itemHash)) return;seen.add(itemHash);
    const value=isObject(change) && isObject(change.value) ? change.value : {};
    const formId=identity(value.form_id);const leadId=identity(value.leadgen_id);const created=epoch(value.created_time);
    const createdAt=created===null ? null : new Date(created*1000).toISOString();
    const summary={ pageId,bytes:Buffer.byteLength(encoded),sha256:itemHash };
    if (isObject(change) && typeof change.field==='string' && change.field!=='leadgen') {
      // Another field subscribed on the same Page. Its content is not ours to keep.
      exceptions.push({ reason:'SOURCE_FIELD_UNSUPPORTED',pageId,formId:null,leadId:null,createdAt:null,itemHash,
        raw:{ ...summary,field:change.field.slice(0,80).replace(/[^A-Za-z0-9_.-]/g,'?') } });return;
    }
    const optional=['ad_id','adgroup_id','adset_id','campaign_id'].every((key)=>value[key]==null || identity(value[key])!==null);
    // Preserve the notification, including opaque legacy adgroup_id. Retrieval resolves actual Ad Set/Campaign IDs later.
    const raw={ pageId,entryTime:time,change };
    const keep=summary.bytes<=32768 && !/\\u0000|\\ud[89a-f]/i.test(encoded);
    if (!isObject(change) || change.field!=='leadgen' || !pageId || identity(value.page_id)!==pageId || epoch(time)===null
      || !formId || !leadId || !createdAt || !optional || !keep)
      exceptions.push({ reason:'SOURCE_ITEM_INVALID',pageId,formId,leadId,createdAt,itemHash,raw:keep ? raw : summary });
    else events.push({ pageId,formId,leadId,createdAt,raw,itemHash });
  };
  for (const entry of body.entry) {
    if (!isObject(entry) || !Array.isArray(entry.changes) || !entry.changes.length) { add(isObject(entry) ? identity(entry.id) : null,null,entry);continue; }
    for (const change of entry.changes) add(identity(entry.id),entry.time,change);
  }
  return { events,exceptions };
}

// Known Pages only. Returns the notifications that name a lead already stored for another Page or Form.
export async function storeSourceNotifications(tx:postgres.TransactionSql,connection:{ id:string;version:number },
  events:(SourceNotification & { pageRowId:string })[],envelopeHash:Buffer):Promise<SourceNotification[]> {
  if (!events.length) return [];
  await tx`INSERT INTO source_webhook_event (connection_id,connection_version,page_id,external_page_id,external_form_id,external_lead_id,
      source_created_at,raw_notification,envelope_hash)
    SELECT ${connection.id},${connection.version},e."pageRowId",e."pageId",e."formId",e."leadId",e."createdAt",e.raw,${envelopeHash}
    FROM jsonb_to_recordset(${tx.json(events as unknown as postgres.JSONValue)}) AS e("pageRowId" uuid,"pageId" text,"formId" text,"leadId" text,
      "createdAt" timestamptz,raw jsonb) ON CONFLICT (connection_id,external_lead_id) DO NOTHING`;
  const stored=await tx`SELECT external_lead_id,external_page_id,external_form_id FROM source_webhook_event
    WHERE connection_id=${connection.id} AND external_lead_id IN ${tx(events.map((event)=>event.leadId))}`;
  const known=new Map(stored.map((row)=>[row.external_lead_id as string,row]));
  return events.filter((event)=>known.get(event.leadId)?.external_page_id!==event.pageId || known.get(event.leadId)?.external_form_id!==event.formId);
}
export async function storeSourceExceptions(tx:postgres.TransactionSql,connection:{ id:string;version:number },
  exceptions:SourceException[],envelopeHash:Buffer):Promise<void> {
  if (exceptions.length) await tx`INSERT INTO source_webhook_exception (connection_id,connection_version,item_hash,reason,external_page_id,
      external_form_id,external_lead_id,source_created_at,raw_notification,envelope_hash)
    SELECT ${connection.id},${connection.version},e."itemHash",e.reason,e."pageId",e."formId",e."leadId",e."createdAt",e.raw,${envelopeHash}
    FROM jsonb_to_recordset(${tx.json(exceptions as unknown as postgres.JSONValue)}) AS e("itemHash" text,reason text,"pageId" text,"formId" text,
      "leadId" text,"createdAt" timestamptz,raw jsonb) ON CONFLICT (connection_id,item_hash) DO NOTHING`;
}
// A Page that was unknown when its notifications arrived has now been discovered. The caller holds the Connection lock.
export async function replayDiscoveredPages(tx:postgres.TransactionSql,connectionId:string,connectionVersion:number):Promise<number> {
  const replayed=await tx`WITH waiting AS MATERIALIZED(SELECT x.*,p.id AS page_id FROM source_webhook_exception x JOIN source_resource p
      ON p.connection_id=x.connection_id AND p.resource_kind='PAGE' AND p.active AND p.external_id=x.external_page_id
      WHERE x.connection_id=${connectionId} AND x.reason='SOURCE_PAGE_UNKNOWN' AND x.resolved_at IS NULL ORDER BY x.received_at,x.id FOR UPDATE OF x)
    INSERT INTO source_webhook_event (connection_id,connection_version,page_id,external_page_id,external_form_id,external_lead_id,
      source_created_at,raw_notification,envelope_hash) SELECT connection_id,${connectionVersion},page_id,external_page_id,external_form_id,
      external_lead_id,source_created_at,raw_notification,envelope_hash FROM waiting
    ON CONFLICT (connection_id,external_lead_id) DO NOTHING RETURNING id`;
  await tx`UPDATE source_webhook_exception x SET resolved_at=clock_timestamp(),resolution='PAGE_DISCOVERED'
    FROM source_webhook_event e WHERE x.connection_id=${connectionId} AND x.reason='SOURCE_PAGE_UNKNOWN' AND x.resolved_at IS NULL
      AND e.connection_id=x.connection_id AND e.external_lead_id=x.external_lead_id AND e.external_page_id=x.external_page_id
      AND e.external_form_id=x.external_form_id`;
  return replayed.length;
}
