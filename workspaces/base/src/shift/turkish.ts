import type { SmsShiftTableDef } from './sms-shift-tables.ts';

/**
 * The Turkish single shift table: `Ğ İ Ş ç ğ ı ş` and the characters of the default extension
 * table, two septets each. Attach it once at start: `smsShiftTables.attach(turkishShiftTable)`.
 * @see 3GPP TS 23.038 A.2.1
 */
export const turkishShiftTable: SmsShiftTableDef = Object.freeze({
  name: 'turkish',
  single: new Set('\f^{}\\[~]|€ĞİŞçğış'),
});
