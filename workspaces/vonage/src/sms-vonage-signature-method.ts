// leyyo-define:literal
const ITEMS = ['md5hash', 'md5', 'sha1', 'sha256', 'sha512'] as const;
/**
 * How a Vonage account signs the requests and webhooks of the SMS API, as the dashboard names it:
 * `md5hash`, the MD5 of the string to sign with the signature secret appended (Vonage's default),
 * or the HMAC of the string keyed with the signature secret (`md5`, `sha1`, `sha256`, `sha512`).
 * The values are Vonage's own names.
 * @see https://developer.vonage.com/en/getting-started/concepts/signing-messages
 */
export type SmsVonageSignatureMethod = (typeof ITEMS)[number];
/** The signature methods of Vonage's SMS API. */
export const SmsVonageSignatureMethodItems: readonly [
  SmsVonageSignatureMethod,
  ...SmsVonageSignatureMethod[],
] = ITEMS;
