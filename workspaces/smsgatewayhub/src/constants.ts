import {
  SmsAuthenticationError,
  SmsInvalidNumberError,
  SmsProviderError,
  SmsQuotaError,
  SmsRejectedError,
  type SmsErrorClass,
  type SmsReportStatus,
} from '@leyyo/sms';
import type { SmsSmsgatewayhubChannel } from './config/smsgatewayhub.config.ts';

/** The most recipients of one request: 100 numbers. */
export const SMS_SMSGATEWAYHUB_MAX_RECIPIENTS = 100;

/** The `Channel` of the API. */
export const CHANNELS: Readonly<Record<SmsSmsgatewayhubChannel, string>> = {
  transactional: '2',
  promotional: '1',
  otp: 'OTP',
  international: 'INT',
};

/** The `DCS` of a text in the GSM alphabet. */
export const DCS_GSM = '0';

/** The `DCS` of a text in Unicode. */
export const DCS_UNICODE = '8';

/** A DLT header: 6 letters or digits. */
export const HEADER = /^[A-Za-z0-9]{6}$/;

/** The code of a request that was taken: `000`, or `0` as the other calls answer it. */
export const SUCCESS = '000';

/**
 * SMSGatewayHub's error codes. Any but `000` says that the request was rejected before it reached
 * an operator, so nothing went.
 * @see https://www.smsgatewayhub.com/api-error-codes
 */
export const CODES: Readonly<Partial<Record<string, SmsErrorClass>>> = {
  '001': SmsAuthenticationError, // no login details
  '003': SmsRejectedError, // no sender
  '004': SmsRejectedError, // no text
  '005': SmsRejectedError, // no message data
  '006': SmsProviderError, // a generic error
  '007': SmsAuthenticationError, // a wrong key
  '008': SmsAuthenticationError, // the account is not active
  '009': SmsAuthenticationError, // the account is locked
  '010': SmsAuthenticationError, // the API is not enabled for the account or the route
  '011': SmsAuthenticationError, // an IP address that is not allowed
  '012': SmsRejectedError, // the length of the text
  '013': SmsInvalidNumberError, // a number that is not valid
  '014': SmsAuthenticationError, // the account is locked for spam
  '015': SmsAuthenticationError, // a sender not approved on DLT or not of the account
  '017': SmsRejectedError, // a wrong group
  '018': SmsRejectedError, // several messages to a group
  '019': SmsRejectedError, // a wrong schedule time
  '020': SmsRejectedError, // no text or no number
  '021': SmsQuotaError, // not enough credits
  '022': SmsRejectedError, // a wrong job id
  '023': SmsRejectedError, // a missing parameter
  '024': SmsRejectedError, // the text does not match the DLT template
  '025': SmsRejectedError, // an empty field
  '026': SmsRejectedError, // a wrong date range
  '027': SmsRejectedError, // the number did not opt in
};

/**
 * The states of a message, their letters only and in lower case.
 * @see https://www.smsgatewayhub.com/live-delivery-reports
 */
export const SMSGATEWAYHUB_STATUSES: Readonly<Partial<Record<string, SmsReportStatus>>> = {
  messageinqueue: 'queued',
  submittedtocarrier: 'sent',
  delivered: 'delivered',
  expired: 'expired',
  undelivered: 'failed',
  rejected: 'rejected',
};
