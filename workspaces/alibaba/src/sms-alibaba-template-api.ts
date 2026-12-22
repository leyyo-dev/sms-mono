// leyyo-define:literal
const ITEMS = ['send-sms', 'send-message-with-template'] as const;
/**
 * The operation a template goes through: `send-sms` is `SendSms` (2017-05-25), the one of China
 * site accounts; `send-message-with-template` is `SendMessageWithTemplate` (2018-05-01), which
 * sends the templates of the international console to the Chinese mainland only.
 */
export type SmsAlibabaTemplateApi = (typeof ITEMS)[number];
/** The operations a template can go through. */
export const SmsAlibabaTemplateApiItems: readonly [
  SmsAlibabaTemplateApi,
  ...SmsAlibabaTemplateApi[],
] = ITEMS;
