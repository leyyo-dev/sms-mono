// leyyo-define:literal
const ITEMS = ['turkish'] as const;
/**
 * A national language shift table of GSM-7 the parts of a text may be counted with: `turkish`, the
 * Turkish single shift table (`ç ğ ı ş Ğ İ Ş` in two septets each), whose header takes 3 octets in
 * every part.
 * @see 3GPP TS 23.038 6.2.1.2, A.2.1
 * @see 3GPP TS 23.040 9.2.3.24.16
 */
export type SmsShiftTable = (typeof ITEMS)[number];
/** The national language shift tables `smsSegmentTool` counts with. */
export const SmsShiftTableItems: readonly [SmsShiftTable, ...SmsShiftTable[]] = ITEMS;
