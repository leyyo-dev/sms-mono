// leyyo-define:literal
const ITEMS = ['sms', 'voice', 'email'] as const;
/**
 * How a verification code reaches its owner: `sms` (a text message), `voice` (a call that reads the
 * code) or `email`. Which of them a connection offers is its driver's (`channels`).
 */
export type SmsVerifyChannel = (typeof ITEMS)[number];
/** The channels of a verification code. */
export const SmsVerifyChannelItems: readonly [SmsVerifyChannel, ...SmsVerifyChannel[]] = ITEMS;
