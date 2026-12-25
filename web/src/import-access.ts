import { codeOf } from './api.js';

const lost = new Set(['IMPORT_ACCESS_REVOKED', 'IMPORT_CONTEXT_CHANGED', 'IMPORT_SCOPE_NOT_AVAILABLE',
  'IMPORT_FILE_NOT_FOUND', 'IMPORT_FILE_UNAVAILABLE', 'FORBIDDEN']);
/** This person may no longer see the file, so the import screens must close it. An ended session is handled by the sign-in screen. */
export const importAccessLost = (failure: unknown): boolean => lost.has(codeOf(failure));
