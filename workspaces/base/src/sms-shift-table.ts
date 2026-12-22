// leyyo-define:literal
const ITEMS = ['turkish', 'spanish', 'portuguese'] as const;
/**
 * A national language shift table of GSM-7 the parts of a text may be counted with: `turkish`
 * (`ç ğ ı ş Ğ İ Ş` in two septets each), `spanish` (`ç Á Í Ó Ú á í ó ú`) and `portuguese`
 * (`ê ç Ô ô Á á Ê À Í Ó Ú Ã Õ Â í ó ú ã õ â`): the single shift table of the language, whose header
 * takes 3 octets in every part. Each is a sub-entry of the package (`@leyyo/sms/shift/turkish`),
 * attached with `smsShiftTables.attach(...)`.
 * @see 3GPP TS 23.038 6.2.1.2, A.2
 * @see 3GPP TS 23.040 9.2.3.24.16
 */
export type SmsShiftTable = (typeof ITEMS)[number];
/** The national language shift tables `smsSegmentTool` counts with. */
export const SmsShiftTableItems: readonly [SmsShiftTable, ...SmsShiftTable[]] = ITEMS;
