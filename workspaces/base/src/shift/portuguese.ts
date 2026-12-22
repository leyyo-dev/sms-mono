import type { SmsShiftTableDef } from './sms-shift-tables.ts';

/**
 * The Portuguese single shift table: `ê ç Ô ô Á á Ê À Í Ó Ú Ã Õ Â í ó ú ã õ â` and the characters
 * of the default extension table, two septets each (the Greek capitals it repeats are in the
 * default alphabet, one septet). Attach it once at start:
 * `smsShiftTables.attach(portugueseShiftTable)`. The Portuguese locking shift table is not
 * counted.
 * @see 3GPP TS 23.038 A.2.3
 */
export const portugueseShiftTable: SmsShiftTableDef = Object.freeze({
  name: 'portuguese',
  single: new Set('\f^{}\\[~]|€êçÔôÁáÊÀÍÓÚÃÕÂíóúãõâ'),
});
