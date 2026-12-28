import {
  SmsAuthenticationError,
  SmsInvalidNumberError,
  SmsProviderError,
  SmsQuotaError,
  SmsRejectedError,
  SmsUnavailableError,
  type SmsErrorClass,
  type SmsReportStatus,
} from '@leyyo/sms';

/** The most recipients of one call (`phone`). */
export const SMS_UNISENDER_MAX_RECIPIENTS = 150;

/** The longest text: 1000 characters. */
export const MAX_TEXT_LENGTH = 1000;

/** An alpha name: 3 to 11 Latin letters, digits, `-`, `_` and `.`, without a space. */
export const SENDER = /^[A-Za-z0-9\-_.]{3,11}$/;

/** The form of an error code (`invalid_api_key`); a text is none, as it may hold a number. */
export const CODE = /^[a-z][a-z_]{0,63}$/;

/**
 * Unisender's error codes: the common ones and those of `sendSms`.
 * @see https://www.unisender.com/ru/support/api/common/api-errors/
 * @see https://www.unisender.com/ru/support/api/messages/sendsms/
 */
export const CODES: Readonly<Partial<Record<string, SmsErrorClass>>> = {
  unspecified: SmsProviderError, // only its text says more
  invalid_api_key: SmsAuthenticationError,
  access_denied: SmsAuthenticationError, // the API is off, or no right to the method
  unknown_method: SmsRejectedError,
  invalid_arg: SmsRejectedError, // a wrong argument; an alpha name that is not registered
  not_enough_money: SmsQuotaError,
  retry_later: SmsUnavailableError, // a temporary failure
  api_call_limit_exceeded_for_api_key: SmsQuotaError,
  api_call_limit_exceeded_for_ip: SmsQuotaError,
  src_invalid: SmsRejectedError, // a wrong sender
  dest_invalid: SmsInvalidNumberError, // a wrong number
  has_been_sent: SmsRejectedError, // an SMS went to this number less than a minute ago
  unsubscribed_globally: SmsRejectedError, // the recipient opted out
};

/** The codes about one recipient: for a call to several they do not say what became of the rest. */
export const RECIPIENT_CODES: ReadonlySet<string> = new Set([
  'dest_invalid',
  'has_been_sent',
  'unsubscribed_globally',
]);

/** The webhook event of the status of an SMS. */
export const SMS_EVENT = 'sms_status';

/**
 * The statuses of an SMS.
 * @see https://www.unisender.com/ru/support/api/messages/check-sms/
 */
export const UNISENDER_STATUSES: Readonly<Partial<Record<string, SmsReportStatus>>> = {
  not_sent: 'queued',
  ok_sent: 'sent',
  ok_delivered: 'delivered',
  err_src_invalid: 'rejected',
  err_dest_invalid: 'rejected',
  err_not_allowed: 'rejected', // the operator is not served
  err_skip_letter: 'failed', // the number or the message was changed or removed meanwhile
  err_delivery_failed: 'failed',
  err_expired: 'expired',
  err_lost: 'failed',
  err_internal: 'failed',
};
