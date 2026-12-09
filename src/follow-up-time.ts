import type postgres from 'postgres';
import { HttpError } from './security.js';

export const followUpLocalTimeProperties = {
  dueLocal: { type:'string', pattern:'^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}$' },
  timezone: { type:'string', minLength:1, maxLength:100 },
} as const;

export type FollowUpTimeInput = { dueAt?:string; dueLocal?:string; timezone?:string };

export function resolveFollowUpLocalTime(wall: string, timezone: string): string {
  const expected = Date.parse(wall+'Z');
  if (!Number.isFinite(expected) || new Date(expected).toISOString().slice(0,16)!==wall)
    throw new HttpError(400,'FOLLOW_UP_TIME_INVALID');
  const formatter=new Intl.DateTimeFormat('sv-SE',{
    timeZone:timezone,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23',
  });
  const inZone=(instant:number)=>Date.parse(formatter.format(instant).replace(' ','T')+'Z');
  const matches=new Set<number>();
  // Sample both sides of any offset change around the requested local date and verify by round-trip.
  for (const hours of [-36,-24,-12,0,12,24,36]) {
    const sample=expected+hours*3_600_000;
    const candidate=expected-(inZone(sample)-sample);
    if (inZone(candidate)===expected) matches.add(candidate);
  }
  if (!matches.size) throw new HttpError(400,'FOLLOW_UP_TIME_NONEXISTENT');
  if (matches.size!==1) throw new HttpError(400,'FOLLOW_UP_TIME_AMBIGUOUS');
  return new Date(matches.values().next().value!).toISOString();
}

export async function effectiveFollowUpTimezone(tx: postgres.TransactionSql,campaignId:string,branchId:string):Promise<string> {
  const [row]=await tx`SELECT COALESCE(c.follow_up_timezone,b.timezone) AS timezone FROM campaign c JOIN branch b ON b.id=c.branch_id
    WHERE c.id=${campaignId} AND b.id=${branchId}`;
  return row!.timezone;
}

export async function resolveFollowUpTime(tx:postgres.TransactionSql,lead:{campaign_id:string;branch_id:string},input:FollowUpTimeInput) {
  if (input.dueLocal===undefined && input.timezone===undefined) return input.dueAt;
  if (input.dueAt!==undefined || !input.dueLocal || !input.timezone) throw new HttpError(400,'FOLLOW_UP_TIME_INVALID');
  const current=await effectiveFollowUpTimezone(tx,lead.campaign_id,lead.branch_id);
  if (current!==input.timezone) throw new HttpError(409,'FOLLOW_UP_TIMEZONE_CHANGED');
  return resolveFollowUpLocalTime(input.dueLocal,current);
}
