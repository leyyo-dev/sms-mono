import {
  SmsAuthenticationError,
  SmsInvalidNumberError,
  SmsProviderError,
  SmsQuotaError,
  SmsRejectedError,
  type SmsErrorClass,
  type SmsReportStatus,
} from '@leyyo/sms';

/** The most recipients of one request (`recipients`). */
export const SMS_TURBOSMS_MAX_RECIPIENTS = 5000;

/** The longest text in the GSM alphabet: 1521 characters (10 parts). */
export const MAX_GSM_UNITS = 1521;

/** The longest text in Unicode, a Cyrillic one: 661 characters (10 parts). */
export const MAX_UCS2_UNITS = 661;

/** A minute, the unit of the recommended form of `start_time`. */
export const MINUTE_MS = 60_000;

/** An hour. */
export const HOUR_MS = 60 * MINUTE_MS;

/** How far ahead `start_time` may be: 14 days. */
export const MAX_SCHEDULE_MS = 14 * 24 * HOUR_MS;

/** The offsets of Kyiv's clock from UTC, in hours: winter and summer. */
export const KYIV_OFFSETS = [2, 3] as const;

/** The id of a registered pattern (`pattern_id`), an integer. */
export const PATTERN_ID = /^[1-9]\d{0,14}$/;

/** The keys of a pattern's variables: `%1%` to `%8%`. */
export const PATTERN_KEY = /^[1-8]$/;

/** The wall clock of Kyiv, for `start_time` and the times of the events. */
export const KYIV = new Intl.DateTimeFormat('en-US', {
  timeZone: 'Europe/Kyiv',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
});

/** The webhook event of the delivery status of an SMS sent through the HTTP API. */
export const SMS_EVENT = 'DLR_SMS_API';

/** The statuses of TurboSMS's delivery events. */
export const TURBOSMS_STATUSES: Readonly<Partial<Record<string, SmsReportStatus>>> = {
  DELIVRD: 'delivered',
  READ: 'delivered', // Viber only
  EXPIRED: 'expired',
  UNDELIV: 'failed',
  REJECTD: 'rejected',
};

/** The `response_code`s of a request that was taken. */
export const REQUEST_OK: ReadonlySet<string> = new Set([
  '0', // OK
  '800', // accepted into the queue
  '801', // sent
  '802', // accepted, some recipients were not
  '803', // sent, some recipients were not
]);

/** The `response_code`s of a recipient whose message was taken. */
export const RECIPIENT_OK: ReadonlySet<string> = new Set(['0', '800', '801']);

/**
 * TurboSMS's `response_code`s of a request or a recipient that failed, those an SMS can get.
 * @see https://turbosms.ua/ua/api.html "Коди результату обробки запитів"
 */
export const CODES: Readonly<Partial<Record<string, SmsErrorClass>>> = {
  '103': SmsAuthenticationError, // no token
  '104': SmsRejectedError, // no data in the request
  '105': SmsAuthenticationError, // a wrong token
  '106': SmsAuthenticationError, // the user is blocked
  '200': SmsRejectedError, // no sender
  '201': SmsRejectedError, // no text
  '202': SmsRejectedError, // no recipients
  '203': SmsQuotaError, // not enough balance
  '300': SmsRejectedError, // an incorrect request
  '301': SmsAuthenticationError, // an incorrect token
  '302': SmsRejectedError, // an incorrect sender
  '303': SmsRejectedError, // an incorrect start time
  '304': SmsRejectedError, // an incorrect text
  '305': SmsInvalidNumberError, // a number whose country and operator are not recognized
  '321': SmsRejectedError, // an incorrect pattern_id
  '322': SmsRejectedError, // incorrect recipients_vars
  '400': SmsAuthenticationError, // a sender the user may not use
  '401': SmsAuthenticationError, // a sender that is not active (not paid, not registered)
  '403': SmsRejectedError, // a start time out of its limits
  '404': SmsRejectedError, // the number is on the stop list
  '405': SmsRejectedError, // the number of recipients
  '406': SmsAuthenticationError, // a country the account may not send to
  '407': SmsRejectedError, // the recipient is already in the request
  '411': SmsRejectedError, // a parameter out of its values
  '412': SmsRejectedError, // forbidden words in the text
  '413': SmsRejectedError, // a text that is too long
  '421': SmsRejectedError, // the sender does not take this type of message
  '427': SmsRejectedError, // the same message within 90 seconds
  '428': SmsQuotaError, // too many messages to one recipient (5 in 10 seconds, 10 in 60)
  '434': SmsAuthenticationError, // a forbidden sender name
  '436': SmsQuotaError, // the limit of messages of the IP address
  '437': SmsQuotaError, // the limit of spending of the IP address
  '438': SmsQuotaError, // no parallel sends from the IP address
  '439': SmsRejectedError, // the pattern can't be used for a send
  '440': SmsRejectedError, // the pattern does not take the sender
  '441': SmsRejectedError, // incorrect values of the variables
  '443': SmsRejectedError, // the text of the pattern
  '502': SmsRejectedError, // the body of the request was not understood
  '503': SmsProviderError, // the SMS could not be sent
};
