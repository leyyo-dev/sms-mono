// leyyo-define:literal
const ITEMS = ['pending', 'approved', 'expired', 'failed'] as const;
/**
 * Where a verification stands: `pending` (the code was sent and may still be checked, also after
 * a wrong code), `approved` (the right code was given), `expired` (its time ran out) or `failed`
 * (no try is left, or it was canceled).
 */
export type SmsVerifyStatus = (typeof ITEMS)[number];
/** The statuses of a verification. */
export const SmsVerifyStatusItems: readonly [SmsVerifyStatus, ...SmsVerifyStatus[]] = ITEMS;
