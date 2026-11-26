import type { SmsReportStatus } from './sms-report-status.ts';

/**
 * A delivery report (the provider's webhook) as it came: the address the provider called (with its
 * query), the headers and the body exactly as received, before any parsing; a parsed and printed
 * body no longer matches the signature.
 */
export interface SmsNotification {
  /**
   * The full address the provider called, with its query: Twilio and Plivo sign it, Infobip and
   * Sinch carry the secret of the address in it. A driver whose options give the callback address
   * (`statusCallback` of Twilio) takes that one.
   */
  readonly url?: string;
  /** The headers of the request; names in any case, a value or a list. */
  readonly headers: Readonly<Record<string, string | readonly string[] | undefined>>;
  /** The raw body. */
  readonly body: string | Uint8Array;
}

/** The report of one message to one recipient, the same for every provider. */
export interface SmsReport {
  /** The provider's id of the message: `messageId` of the result of `send`. */
  readonly messageId: string;
  /** The recipient in E.164 when the provider says it. */
  readonly to?: string;
  /** Where the message stands. */
  readonly status: SmsReportStatus;
  /** The provider's own status, as it sent it. */
  readonly providerStatus: string;
  /** The provider's code or text of a failure, when it gives one. */
  readonly reason?: string;
  /** When it happened (ISO 8601), when the provider says it. */
  readonly at?: string;
}

/** A notification as drivers get it: lower-case headers with one value, the body as text. */
export interface WireReport {
  readonly url: string | undefined;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: string;
  /** The body as bytes, for a signature over them. */
  readonly bytes: Uint8Array;
}
