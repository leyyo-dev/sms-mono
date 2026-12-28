import {
  SmsAuthenticationError,
  SmsInvalidNumberError,
  SmsQuotaError,
  SmsRejectedError,
  type SmsErrorClass,
  type SmsReportStatus,
} from '@leyyo/sms';

/** The longest text (`mes`): 1000 characters. */
export const SMS_SMSC_MAX_TEXT = 1000;

/** A minute, the unit of `valid`. */
export const MINUTE_MS = 60_000;

/** The longest validity (`valid`): 24 hours. */
export const MAX_VALIDITY_MS = 24 * 60 * MINUTE_MS;

/**
 * A text SMSC does not send as an SMS: a prefix at its start turns it into a call, a messenger
 * message, an e-mail, a ping or an HLR request.
 */
export const CHANNEL_PREFIX = /^\s*__(?:CALL|VIBER|SOC|MAIL|BOT|PING|HLR|AUTH)__/i;

/** What starts the sender's own comment in a text: SMSC does not send what follows it. */
export const COMMENT_MARK = /\r?\n~~~\r?\n/;

/** The `error_code`s of a request that was not taken. */
export const REQUEST_CODES: Readonly<Partial<Record<string, SmsErrorClass>>> = {
  '1': SmsRejectedError, // an error in the parameters
  '2': SmsAuthenticationError, // a wrong login or password, or an IP address not allowed
  '3': SmsQuotaError, // not enough money
  '4': SmsQuotaError, // the IP address is blocked for a while, after too many errors
  '5': SmsRejectedError, // a wrong date
  '6': SmsRejectedError, // the message is forbidden (its text or its sender)
  '7': SmsInvalidNumberError, // a wrong phone number
  '8': SmsInvalidNumberError, // the message can't be delivered to the number
  '9': SmsQuotaError, // the same request within a minute, or 15 and more at the same time
};

/**
 * The error codes of one number (`error` of `phones`) that say its SMS was not taken. Left out, so
 * neither accepted nor refused: 220 (the operator's queue is full, SMSC tries again), 245 (no
 * status came) and those of calls.
 */
export const NUMBER_CODES: Readonly<Partial<Record<string, SmsErrorClass>>> = {
  '1': SmsInvalidNumberError, // the subscriber does not exist
  '6': SmsRejectedError, // the subscriber is not on the network
  '11': SmsInvalidNumberError, // the subscriber can't get SMS
  '12': SmsRejectedError, // an error of the handset or the SIM card
  '13': SmsRejectedError, // the subscriber is blocked
  '21': SmsInvalidNumberError, // the handset does not support the service
  '219': SmsRejectedError, // the SIM card was replaced
  '238': SmsRejectedError, // no template fits
  '239': SmsAuthenticationError, // an IP address that is not allowed
  '243': SmsRejectedError, // no contract for bulk or advertising messages
  '244': SmsRejectedError, // bulk messages are forbidden for the account
  '246': SmsRejectedError, // out of the sending hours of the account
  '247': SmsQuotaError, // the daily limit of the account
  '248': SmsInvalidNumberError, // no route to the number
  '249': SmsInvalidNumberError, // a wrong number format
  '250': SmsRejectedError, // the number is excluded by the settings of the account
  '251': SmsQuotaError, // the daily limit of one number
  '252': SmsRejectedError, // a forbidden number
  '253': SmsRejectedError, // the spam filter
  '254': SmsRejectedError, // a sender that is not registered
  '255': SmsRejectedError, // the operator refused it
};

/** The statuses of one number (`status` of `phones`) that say its SMS was not taken. */
export const NUMBER_STATUSES: Readonly<Partial<Record<string, SmsErrorClass>>> = {
  '20': SmsRejectedError, // can't be delivered
  '22': SmsInvalidNumberError, // a wrong number
  '23': SmsRejectedError, // forbidden
  '24': SmsQuotaError, // not enough money
  '25': SmsInvalidNumberError, // a number that can't be reached
};

/** The statuses of one number whose SMS was taken; also none at all. */
export const NUMBER_TAKEN: ReadonlySet<string> = new Set(['', '-1', '0', '1', '2', '4']);

/** The errors of one number whose SMS was taken: none, and the account's test mode. */
export const NUMBER_NO_ERROR: ReadonlySet<string> = new Set(['', '0', '200']);

/** The statuses of a delivery report. */
export const SMSC_STATUSES: Readonly<Partial<Record<string, SmsReportStatus>>> = {
  '-3': 'unknown', // not found
  '-2': 'queued', // stopped before it went to the operator
  '-1': 'queued', // waits to be sent
  '0': 'sent', // given to the operator
  '1': 'delivered',
  '2': 'delivered', // read
  '3': 'expired',
  '4': 'delivered', // the short link was opened
  '20': 'failed', // can't be delivered
  '22': 'rejected', // a wrong number
  '23': 'rejected', // forbidden
  '24': 'rejected', // not enough money
  '25': 'rejected', // a number that can't be reached
};

/** The error code of a status that never came from the operator. */
export const NO_STATUS = '245';

/** The types of a delivery report of an SMS: plain, flash, binary, WAP push. */
export const SMS_TYPES: ReadonlySet<string> = new Set(['0', '1', '2', '3']);
