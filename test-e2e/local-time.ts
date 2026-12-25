/** The value of a date and time field with seconds, in this computer's zone. The browser drops the seconds when they are zero. */
export const localTime = (value: Date) =>
  new Date(value.getTime() - value.getTimezoneOffset() * 60_000).toISOString().slice(0, 19).replace(/:00$/, '');
