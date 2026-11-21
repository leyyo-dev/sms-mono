// samet-define:literal
const ITEMS = ['gsm-7', 'ucs-2'] as const;
/**
 * How the text of an SMS is encoded: `gsm-7`, the GSM 7-bit default alphabet with its extension
 * table (160 characters in one part), or `ucs-2`, UTF-16 (70 characters in one part).
 * @see 3GPP TS 23.038 6.2.1
 */
export type SmsEncoding = (typeof ITEMS)[number];
/** The encodings of an SMS text. */
export const SmsEncodingItems: readonly [SmsEncoding, ...SmsEncoding[]] = ITEMS;
