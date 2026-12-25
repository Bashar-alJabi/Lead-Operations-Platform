import type { HTMLAttributes } from 'react';
import { factLabel, factText } from './policy-facts.js';
import type { ReasonLocale } from './reason-text.js';

type Value = string | number | boolean | null | undefined | Value[] | { [key: string]: Value };
type Props = Omit<HTMLAttributes<HTMLDListElement>, 'children'> & { value: Record<string, unknown>; locale: ReasonLocale };

/** A saved policy or its preview as labelled lines instead of stored data. */
export function PolicyFacts({ value, locale, ...rest }: Props) {
  return <dl className="inbound-target-summary" {...rest}>{Object.entries(value as Record<string, Value>).map(([key, item]) =>
    <div key={key} data-fact={key}><dt>{factLabel(key, locale)}</dt><dd>{Array.isArray(item)
      ? item.map((part) => factText(part as string | number, locale)).join(' · ') || '—'
      : item !== null && typeof item === 'object' ? <PolicyFacts value={item} locale={locale} /> : <bdi>{factText(item, locale)}</bdi>}</dd></div>)}</dl>;
}
