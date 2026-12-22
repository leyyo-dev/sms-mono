import type { SmsShiftTableDef } from './sms-shift-tables.ts';

/**
 * The Spanish single shift table: `ç Á Í Ó Ú á í ó ú` and the characters of the default extension
 * table, two septets each. Attach it once at start: `smsShiftTables.attach(spanishShiftTable)`.
 * @see 3GPP TS 23.038 A.2.2
 */
export const spanishShiftTable: SmsShiftTableDef = Object.freeze({
  name: 'spanish',
  single: new Set('\f^{}\\[~]|€çÁÍÓÚáíóú'),
});
