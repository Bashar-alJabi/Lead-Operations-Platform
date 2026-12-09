import { HttpError } from './security.js';

export type Cursor = { timestamp: string; id: string; version?:number };
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function encodeCursor(cursor: Cursor): string {
  const key = cursor.version===undefined ? [cursor.timestamp,cursor.id] : [cursor.timestamp,cursor.id,cursor.version];
  return Buffer.from(JSON.stringify(key)).toString('base64url');
}

export function decodeCursor(value: string | undefined): Cursor | null {
  if (!value) return null;
  if (value.length > 256) throw new HttpError(400, 'INVALID_CURSOR');
  try {
    const parsed: unknown = JSON.parse(Buffer.from(value, 'base64url').toString('utf8'));
    if (!Array.isArray(parsed) || (parsed.length!==2 && parsed.length!==3) || typeof parsed[0] !== 'string' || typeof parsed[1] !== 'string'
      || !Number.isFinite(Date.parse(parsed[0])) || !uuid.test(parsed[1])
      || (parsed.length===3 && (!Number.isInteger(parsed[2]) || parsed[2]<1 || parsed[2]>2147483647))) throw new Error('bad cursor');
    return { timestamp:parsed[0],id:parsed[1],...(parsed.length===3?{version:parsed[2] as number}:{}) };
  } catch { throw new HttpError(400, 'INVALID_CURSOR'); }
}

export function timestampPage<T extends { id?:unknown; cursor_at?:unknown }>(rows: readonly T[], limit: number) {
  const page = rows.slice(0,limit);
  const last = page.at(-1);
  return {
    items:page.map(({cursor_at,...row})=>row),
    nextCursor:rows.length>limit && last ? encodeCursor({timestamp:String(last.cursor_at),id:String(last.id)}) : null,
  };
}
