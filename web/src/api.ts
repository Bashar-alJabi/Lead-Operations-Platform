import { errorKnown, errorText } from './error-text.js';

const rateNotice = {
  ar: { heading:'بلغت حد الطلبات مؤقتًا.', wait:'حاول مجددًا بعد قليل.', after:(time:string)=>`حاول مجددًا بعد ${time}.` },
  en: { heading:'The request limit was reached temporarily.', wait:'Try again shortly.', after:(time:string)=>`Try again in ${time}.` },
  fr: { heading:'La limite de requêtes est temporairement atteinte.', wait:'Réessayez dans un instant.', after:(time:string)=>`Réessayez dans ${time}.` },
};

function retryDelay(value:string|null):number|null {
  if (!value) return null;
  const seconds = /^\d+$/.test(value) ? Number(value) : (Date.parse(value) - Date.now()) / 1000;
  return Number.isFinite(seconds) ? Math.max(1, Math.ceil(seconds)) : null;
}

function currentLocale() {
  const language = document.documentElement.lang;
  return language === 'ar' || language === 'fr' ? language : 'en';
}

function rateMessage(retryAfter:number|null, code:string) {
  const locale = currentLocale();
  const text = rateNotice[locale];
  const wait = retryAfter === null ? text.wait :
    text.after(new Intl.NumberFormat(locale, { style:'unit', unit:'second', unitDisplay:'long' }).format(retryAfter));
  return `${code === 'SIGN_IN_DELAYED' ? errorText(429, code, locale) : text.heading} ${wait}`;
}

/** A refused request. `code` is for decisions in the interface; the message is the sentence a person reads. */
export class ApiError extends Error {
  constructor(readonly status:number, readonly code:string, readonly retryAfter:number|null = null, readonly detail = '', requestId = '') {
    super(status === 429 && (retryAfter !== null || !errorKnown(code)) ? rateMessage(retryAfter, code)
      : errorText(status, code, currentLocale(), detail, requestId));
  }

  override toString() { return this.message; }
}

/** The code of a refused request, for a screen that has its own wording for it. Never look for a code inside the message. */
export const codeOf = (failure:unknown) => failure instanceof ApiError ? failure.code : '';

/** The interface itself refuses an entry before asking the server, with the same wording. */
export const entryError = (code:string) => new ApiError(400, code);

async function send(path:string, options?:RequestInit):Promise<Response> {
  let response:Response;
  try { response = await fetch(path, { credentials:'same-origin', ...options }); }
  catch (failure) {
    if (options?.signal?.aborted || failure instanceof DOMException && failure.name === 'AbortError') throw failure;
    throw new ApiError(0, 'NETWORK_UNREACHABLE');
  }
  if (response.ok) return response;
  const body = await response.json().catch(() => ({})) as { error?:string; message?:string };
  throw new ApiError(response.status, body.error || `HTTP ${response.status}`, retryDelay(response.headers.get('Retry-After')),
    body.message ?? '', response.headers.get('X-Request-Id') ?? '');
}

/** A file the person saves. Refusals read the same as everywhere else. */
export const fetchFile = (path:string) => send(path);

async function request(path:string, options?:RequestInit):Promise<unknown> {
  const headers = new Headers(options?.headers);
  if (typeof options?.body === 'string' && !headers.has('Content-Type')) headers.set('Content-Type', 'application/json');
  return (await send(path, { ...options, headers })).json().catch(() => ({}));
}

const sessionEnded = (failure:unknown) => failure instanceof ApiError && failure.status === 401 && failure.code === 'AUTH_REQUIRED';
// Signing in again must work while everything else waits.
const signInPath = /^\/api\/(auth\/(login|logout|me|reset|invitations\/accept|forgot)|setup\/)/;

export function createApi(onSessionEnded:() => void = () => {}) {
  const pendingReads = new Map<string, Promise<unknown>>();
  let signedIn = false;
  let ended = false;
  let generation = 0;
  let waiting:{ again:() => void; stop:(reason:unknown) => void }[] = [];

  function end() {
    if (!signedIn || ended) return;
    ended = true;
    onSessionEnded();
  }
  function settle(again:boolean) {
    ended = false;
    generation++;
    const held = waiting;
    waiting = [];
    for (const read of held) if (again) read.again(); else read.stop(new DOMException('The account changed.', 'AbortError'));
  }
  const signInAgain = (signal?:AbortSignal|null) => new Promise<void>((resolve, reject) => {
    if (signal?.aborted) { reject(signal.reason); return; }
    const read = { again:resolve, stop:reject };
    waiting.push(read);
    signal?.addEventListener('abort', () => { waiting = waiting.filter(item => item !== read); reject(signal.reason); }, { once:true });
  });

  /** After the session ends, reads wait for the same person to sign in again and then run. A change is refused: the person repeats it. */
  async function guarded(path:string, options?:RequestInit):Promise<unknown> {
    if (signInPath.test(path)) return request(path, options);
    const read = !options?.method || ['GET','HEAD'].includes(options.method.toUpperCase());
    for (;;) {
      if (ended) {
        if (!read) throw new ApiError(401, 'AUTH_REQUIRED');
        await signInAgain(options?.signal);
      }
      const started = generation;
      try { return await request(path, options); }
      catch (failure) {
        if (!signedIn || !sessionEnded(failure)) throw failure;
        // An answer to the old session says nothing about the one that replaced it.
        if (started === generation) end();
        if (!read) throw failure;
      }
    }
  }

  function api<T>(path:string, options?:RequestInit):Promise<T> {
    if (options) {
      if (options.method && !['GET','HEAD'].includes(options.method.toUpperCase())) pendingReads.clear();
      return guarded(path, options) as Promise<T>;
    }
    const pending = pendingReads.get(path);
    if (pending) return pending as Promise<T>;
    // Only identical, concurrent reads share work. Results never outlive the request.
    const current = guarded(path).finally(() => {
      if (pendingReads.get(path) === current) pendingReads.delete(path);
    });
    pendingReads.set(path, current);
    return current as Promise<T>;
  }
  return Object.assign(api, {
    /** The person is signed in. Reads that waited for the same person continue now. */
    resume() { signedIn = true; settle(true); },
    /** The server no longer accepts this session. */
    end,
    /** Someone else, or nobody, uses this page from now on. Nothing that waited for the previous person may run. */
    release() { signedIn = false; pendingReads.clear(); settle(false); },
  });
}
