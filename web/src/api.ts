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

function rateMessage(retryAfter:number|null) {
  const language = document.documentElement.lang;
  const locale = language === 'ar' || language === 'fr' ? language : 'en';
  const text = rateNotice[locale];
  const wait = retryAfter === null ? text.wait :
    text.after(new Intl.NumberFormat(locale, { style:'unit', unit:'second', unitDisplay:'long' }).format(retryAfter));
  return `${text.heading} ${wait}`;
}

export class ApiError extends Error {
  constructor(readonly status:number, readonly code:string, message:string, readonly retryAfter:number|null) {
    super(status === 429 ? rateMessage(retryAfter) : message);
  }

  override toString() {
    return this.status === 429 ? this.message : super.toString();
  }
}

async function request(path:string, options?:RequestInit):Promise<unknown> {
  const headers = new Headers(options?.headers);
  if (typeof options?.body === 'string' && !headers.has('Content-Type')) headers.set('Content-Type', 'application/json');
  const response = await fetch(path, { credentials:'same-origin', ...options, headers });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new ApiError(response.status, body.error || `HTTP ${response.status}`,
      body.message || body.error || `HTTP ${response.status}`, retryDelay(response.headers.get('Retry-After')));
  }
  return body;
}

export function createApi() {
  const pendingReads = new Map<string, Promise<unknown>>();
  return function api<T>(path:string, options?:RequestInit):Promise<T> {
    if (options) {
      if (options.method && !['GET','HEAD'].includes(options.method.toUpperCase())) pendingReads.clear();
      return request(path, options) as Promise<T>;
    }
    const pending = pendingReads.get(path);
    if (pending) return pending as Promise<T>;
    // Only identical, concurrent reads share work. Results never outlive the request.
    const current = request(path).finally(() => {
      if (pendingReads.get(path) === current) pendingReads.delete(path);
    });
    pendingReads.set(path, current);
    return current as Promise<T>;
  };
}
