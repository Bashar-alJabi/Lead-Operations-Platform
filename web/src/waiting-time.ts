export type WaitingLocale = 'ar' | 'en' | 'fr';

const sentence: Record<WaitingLocale, (time: string) => string> = {
  ar: time => `ينتظر منذ ${time}`,
  en: time => `Waiting for ${time}`,
  fr: time => `En attente depuis ${time}`,
};

const amount = (value: number, unit: string, locale: WaitingLocale) => new Intl.NumberFormat(locale, { style: 'unit', unit, unitDisplay: 'long' }).format(value);

/** A measured time in its two largest units: "3 hours 25 minutes". */
export function durationText(seconds: number | string | null | undefined, locale: WaitingLocale): string {
  if (seconds === null || seconds === undefined || seconds === '') return '—';
  const total = Math.max(0, Math.round(Number(seconds)));
  const [big, unit, small, rest] = total < 3600 ? [60, 'minute', 1, 'second'] as const
    : total < 48 * 3600 ? [3600, 'hour', 60, 'minute'] as const : [86_400, 'day', 3600, 'hour'] as const;
  const large = Math.floor(total / big), left = Math.floor(total % big / small);
  return [large ? amount(large, unit, locale) : '', left || !large ? amount(left, rest, locale) : ''].filter(Boolean).join(' ');
}

/** How long a customer has been waiting, in the largest unit that still says something useful. */
export function waitingText(since: string, locale: WaitingLocale, now = Date.now()): string {
  const minutes = Math.max(1, Math.floor((now - Date.parse(since)) / 60_000));
  const [value, unit] = minutes < 60 ? [minutes, 'minute'] : minutes < 48 * 60 ? [Math.floor(minutes / 60), 'hour'] : [Math.floor(minutes / 1440), 'day'];
  return sentence[locale](amount(value, unit, locale));
}
