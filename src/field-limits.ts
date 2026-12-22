// Shared by the definition editor, value validation and intake readiness.
export const maxManualFields = 200;
export const maxImportColumns = 64;
export const stringLimits: Readonly<Record<string, number>> = {
  LONG_TEXT: 20000, URL: 2048, EMAIL: 320, DATE: 10, TIME: 8, DATETIME: 29,
};
export function stringLimit(type:string) { return stringLimits[type] ?? 500; }
