import {
  SmsAuthenticationError,
  SmsProviderError,
  SmsQuotaError,
  SmsRejectedError,
  SmsUnavailableError,
  type SmsErrorClass,
  type SmsReportStatus,
} from '@leyyo/sms';

/** Netgsm's error codes (`code` of its answer) that say more than the status. */
export const CODES: Readonly<Partial<Record<string, SmsErrorClass>>> = {
  // POST /sms/v3/send
  UNAUTHENTICATED: SmsAuthenticationError, // no token, or an invalid or expired one
  FORBIDDEN: SmsAuthenticationError, // the account or sub-user may not send SMS
  REJECTED_HEADER: SmsAuthenticationError, // the sender is not registered to the account
  REJECTED_IYS: SmsAuthenticationError, // no İYS brand code, or the account is not in İYS mode
  RATE_LIMITED: SmsQuotaError, // 50,000 requests a minute
  INVALID_REQUEST: SmsRejectedError, // a field failed validation
  INVALID_SEND_WINDOW: SmsRejectedError, // startAt more than 18 months ahead
  SERVICE_UNAVAILABLE: SmsUnavailableError,
  INTERNAL_ERROR: SmsProviderError,
  // POST /auth/v3/token
  invalid_credentials: SmsAuthenticationError,
  login_not_permitted: SmsAuthenticationError,
  api_access_denied: SmsAuthenticationError,
  ip_not_allowed: SmsAuthenticationError,
  country_not_allowed: SmsAuthenticationError,
  account_inactive: SmsAuthenticationError,
  service_not_activated: SmsAuthenticationError,
  sub_user_not_permitted: SmsAuthenticationError,
  validation_failed: SmsAuthenticationError, // a missing or wrong user name or password
  rate_limited: SmsQuotaError, // 30 logins a minute per IP
  too_many_failed_attempts: SmsQuotaError, // 5 failed logins a minute
  service_misconfigured: SmsUnavailableError,
  service_unavailable: SmsUnavailableError,
};

/**
 * The `status` codes of Netgsm's delivery report webhook; only finished messages are pushed.
 * @see https://api-docs.netgsm.com.tr/openapi/sms-v3.yaml (`ReportWebhookEntry`)
 */
export const NETGSM_STATUSES: Readonly<Partial<Record<number, SmsReportStatus>>> = {
  1: 'delivered',
  2: 'failed', // not delivered; `errorCode` says why
  3: 'rejected', // a wrong number
  4: 'failed', // not sent to the operator
  8: 'rejected', // the operator refused it
  11: 'failed', // an operator error
  12: 'failed', // a sending error
  13: 'rejected', // a duplicate
  14: 'rejected', // no credit
  15: 'rejected', // the black list
  16: 'rejected', // refused by İYS
  17: 'failed', // an İYS error
  18: 'failed', // the message could not be created
  19: 'rejected', // a wrong number format
  20: 'rejected', // no approval of NTS
  22: 'rejected', // no permission for abroad
};

/** The `status` of a report that was not delivered, whose reason is its `errorCode`. */
export const NOT_DELIVERED = 2;

/** A Turkish number as the webhook writes it: ten digits, no country code. */
export const NATIONAL = /^\d{10}$/;

/** A number in E.164. */
export const E164 = /^\+[1-9]\d{6,14}$/;

/** `deliveredDate` of the webhook: `yyyy-MM-dd HH:mm:ss` on the clock of Turkey (UTC+3). */
export const DELIVERED_DATE = /^(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2}:\d{2})$/;

/** The scope of the token: sending SMS only. */
export const SCOPE = 'sms:send';

/** How long before its end a token is renewed: 5 minutes. */
export const RENEW_BEFORE_MS = 5 * 60 * 1000;

/** How long after a renewal started the next one may: 30 seconds. */
export const RENEW_AGAIN_MS = 30 * 1000;

/** A token is not used in the last 30 seconds of its life: it could end on the way. */
export const END_MARGIN_MS = 30 * 1000;

/** The longest validity: Netgsm cuts a window between `startAt` and `stopAt` to 21 hours. */
export const MAX_VALIDITY_MS = 21 * 60 * 60 * 1000;

/** How far ahead `startAt` may be: 18 months. */
export const MAX_SCHEDULE_MONTHS = 18;

/** The longest `referenceId`; a longer reference is dropped. */
export const MAX_REFERENCE = 50;

/** The most recipients of one call with a template: Netgsm takes 1 to 20 entries. */
export const MAX_TEMPLATE_RECIPIENTS = 20;

/** The id of a Netgsm template: a number. */
export const TEMPLATE_ID = /^[1-9]\d{0,15}$/;

/** A Turkish number in E.164, its national part captured. */
export const TURKISH = /^\+90(\d{10})$/;

/** The reasons of a refused record that are about the number. */
export const NUMBER_REASONS = new Set(['INVALID_RECIPIENT', 'NO_INTERNATIONAL_PERMISSION']);

/** The message of a 429 for an account whose sending is suspended. */
export const SUSPENDED = 'sending is suspended for this account';

/** The wall clock of Istanbul with its offset, for `startAt` and `stopAt`. */
export const ISTANBUL = new Intl.DateTimeFormat('en-US', {
  timeZone: 'Europe/Istanbul',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
  timeZoneName: 'longOffset',
});

/** The fewest characters of an alphanumeric sender id (BTK's rule, sms-22). */
export const MIN_SENDER_ID = 3;

/** The most characters of an alphanumeric sender id (BTK's rule, sms-22). */
export const MAX_SENDER_ID = 11;

/** A letter: what tells a sender id from a phone number or a short code. */
export const LETTER = /[A-Za-z]/;

/** A sender id that imitates a number: digits, with `O` or `I` standing in for `0` or `1`. */
export const NUMBER_LIKE = /^(?=.*\d)[\dOI ]+$/;
