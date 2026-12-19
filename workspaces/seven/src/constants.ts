import {
  SmsAuthenticationError,
  SmsInvalidNumberError,
  SmsProviderError,
  SmsQuotaError,
  SmsRejectedError,
  type SmsErrorClass,
  type SmsReportStatus,
} from '@leyyo/sms';

/** The statuses of seven.io's delivery reports (`data.status` of a `dlr` webhook). */
export const SEVEN_STATUSES: Readonly<Record<string, SmsReportStatus>> = {
  ACCEPTED: 'sent', // accepted by the SMSC
  TRANSMITTED: 'sent', // sent by the SMSC, should arrive soon
  BUFFERED: 'sent', // held by the SMSC while the handset cannot be reached
  DELIVERED: 'delivered',
  READ: 'delivered', // WhatsApp and RCS only; read implies delivered
  NOTDELIVERED: 'failed',
  FAILED: 'failed',
  EXPIRED: 'expired',
  REJECTED: 'rejected', // refused by the operator
};

/** seven.io's return codes (`success` of the answer, or the whole body), but 100 and 101. */
export const CODES: Readonly<Partial<Record<string, SmsErrorClass>>> = {
  '201': SmsRejectedError, // an invalid sender
  '202': SmsInvalidNumberError, // an invalid recipient number
  '301': SmsRejectedError, // `to` not set
  '305': SmsRejectedError, // an invalid text, or more parts than the account allows
  '308': SmsRejectedError, // an unknown or unsupported parameter
  '309': SmsRejectedError, // an attachment refused
  '401': SmsRejectedError, // the text is too long
  '402': SmsRejectedError, // the same SMS within 180 seconds
  '403': SmsQuotaError, // the daily limit of the recipient
  '406': SmsRejectedError, // a premium-rate number
  '407001': SmsRejectedError, // the message was declined
  '407002': SmsRejectedError, // the country is blocked (geo restriction)
  '407003': SmsRejectedError, // the recipient is blocked
  '407004': SmsRejectedError, // the recipient unsubscribed
  '407005': SmsRejectedError, // the price of a part is above the account's maximum
  '500': SmsQuotaError, // not enough credit
  '501': SmsQuotaError, // the daily or monthly spending limit
  '600': SmsProviderError, // an error while sending
  '603': SmsRejectedError, // performance tracking needs a custom domain
  '802': SmsRejectedError, // an invalid label
  '900': SmsAuthenticationError, // authentication failed: the API key
  '901': SmsAuthenticationError, // the signing hash did not match
  '902': SmsAuthenticationError, // the API key may not use this endpoint
  '903': SmsAuthenticationError, // the IP address is not allowed
};
