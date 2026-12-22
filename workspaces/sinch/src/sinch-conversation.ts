import {
  SmsAuthenticationError,
  SmsQuotaError,
  type SmsErrorClass,
  type SmsReport,
  type SmsReportStatus,
  type WireReport,
  type WireSms,
} from '@leyyo/sms';
import { webhookHmac } from '@leyyo/webhook-signature';

/** What a message of the Conversation API is made of, for one recipient. */
interface SinchConversationMessage {
  /** The app that sends (`app_id`). */
  readonly appId: string | undefined;
  /** The recipient in E.164. */
  readonly to: string;
  readonly text: string;
  /** The sender (`SMS_SENDER`); the default originator of the SMS channel when missing. */
  readonly from?: string | undefined;
  /** `SMS_MAX_NUMBER_OF_MESSAGE_PARTS`. */
  readonly maxParts?: number | undefined;
  /** `callback_url`: where the delivery receipts of the message go. */
  readonly callbackUrl?: string | undefined;
  /** The caller's reference, sent as `message_metadata`. */
  readonly reference?: string | undefined;
}

/**
 * The SMS channel of Sinch's Conversation API as data: the body of `messages:send`, its answer,
 * its errors, and its signed callbacks. It makes no call; `SmsSinch` does.
 */
export interface SinchConversation {
  /**
   * The field of a message that the SMS channel of the Conversation API cannot carry, refused
   * before the call (`docs/design.md`, decision 8): `template` (its omni-channel templates are not
   * mapped), `send-at` (`messages:send` has no send time) or `validity` (`ttl` goes only to the
   * channels that support it, and the docs do not say the SMS channel does); `undefined` when
   * the message goes.
   */
  refusedFieldOf(wire: WireSms): string | undefined;
  /**
   * The body of `POST /v1/projects/{project_id}/messages:send` for one recipient: the app, the
   * number as an SMS channel identity, the text, SMS as the only channel, the sender and the most
   * parts as channel properties, the callback address, and the reference as `message_metadata`
   * (dropped over 1,024 characters).
   */
  messageOf(message: SinchConversationMessage): Record<string, unknown>;
  /** `message_id` of the answer; `undefined` for an answer without one. */
  messageIdOf(answer: unknown): string | undefined;
  /**
   * The class of an error answer that says more than its status: a project blocked for credit
   * reasons (`403` with `BILLING_CREDIT_LIMIT_BREACHED`) is a quota error, a `404` an
   * authentication error (the app is not of the project, or not of the region called).
   */
  classOf(answer: unknown, status: number): SmsErrorClass | undefined;
  /** `error.status` of an error answer (`INVALID_ARGUMENT`, `UNAUTHENTICATED`). */
  statusOf(answer: unknown): string | undefined;
  /**
   * Why the signature of a callback cannot be verified with `secret`; `undefined` when it holds.
   * `x-sinch-webhook-signature` is the base64 HMAC-SHA256 of `{raw body}.{nonce}.{timestamp}`
   * (the headers `x-sinch-webhook-signature-nonce` and `-timestamp`), compared in constant time.
   */
  refusalOf(wire: WireReport, secret: string): string | undefined;
  /**
   * The report of a callback: one for a delivery receipt (`message_delivery_report`, the
   * `MESSAGE_DELIVERY` trigger) of the SMS channel, none for any other callback.
   */
  reportsOf(callback: Readonly<Record<string, unknown>>): readonly SmsReport[];
}

/** The longest `message_metadata`: 1,024 characters. */
const MAX_METADATA = 1024;

/** The algorithm of the callback signatures, the only one so far. */
const SIGNATURE_ALGORITHM = 'HmacSHA256';

/**
 * The statuses of the delivery receipts (`message_delivery_report.status`); the SMS channel
 * reports `DELIVERED` or `FAILED`.
 */
const STATUSES: Readonly<Record<string, SmsReportStatus>> = {
  QUEUED_ON_CHANNEL: 'queued',
  DELIVERED: 'delivered',
  READ: 'delivered', // not on SMS; read implies delivered
  FAILED: 'failed',
  SWITCHING_CHANNEL: 'unknown', // not with SMS as the only channel
};

/**
 * @see https://developers.sinch.com/docs/conversation/api-reference/conversation/messages/messages_sendmessage.md
 * @see https://developers.sinch.com/docs/conversation/callbacks.md
 */
class SinchConversationImpl implements SinchConversation {
  refusedFieldOf(wire: WireSms): string | undefined {
    if (wire.template !== undefined) {
      return 'template';
    }
    if (wire.sendAt !== undefined) {
      return 'send-at';
    }
    return wire.validityMs === undefined ? undefined : 'validity';
  }

  messageOf(message: SinchConversationMessage): Record<string, unknown> {
    const { appId, to, text, from, maxParts, callbackUrl, reference } = message;
    const properties: Record<string, string> = {
      ...(from === undefined ? {} : { SMS_SENDER: from }),
      ...(maxParts === undefined ? {} : { SMS_MAX_NUMBER_OF_MESSAGE_PARTS: String(maxParts) }),
    };
    return {
      app_id: appId,
      recipient: { identified_by: { channel_identities: [{ channel: 'SMS', identity: to }] } },
      message: { text_message: { text } },
      // Never another channel of the app.
      channel_priority_order: ['SMS'],
      ...(Object.keys(properties).length === 0 ? {} : { channel_properties: properties }),
      ...(callbackUrl === undefined ? {} : { callback_url: callbackUrl }),
      ...(reference === undefined || reference.length > MAX_METADATA
        ? {}
        : { message_metadata: reference }),
    };
  }

  messageIdOf(answer: unknown): string | undefined {
    return this._textOf(this._objectOf(answer)['message_id']);
  }

  classOf(answer: unknown, status: number): SmsErrorClass | undefined {
    if (status === 404) {
      return SmsAuthenticationError;
    }
    const error = this._objectOf(this._objectOf(answer)['error']);
    const isCreditLimit = [error['status'], error['message']].some(
      (f) => typeof f === 'string' && f.includes('BILLING_CREDIT_LIMIT_BREACHED'),
    );
    return status === 403 && isCreditLimit ? SmsQuotaError : undefined;
  }

  statusOf(answer: unknown): string | undefined {
    return this._textOf(this._objectOf(this._objectOf(answer)['error'])['status']);
  }

  refusalOf(wire: WireReport, secret: string): string | undefined {
    const signature = wire.headers['x-sinch-webhook-signature'];
    const nonce = wire.headers['x-sinch-webhook-signature-nonce'];
    const timestamp = wire.headers['x-sinch-webhook-signature-timestamp'];
    if (signature === undefined || nonce === undefined || timestamp === undefined) {
      return 'no x-sinch-webhook-signature, nonce or timestamp';
    }
    const algorithm = wire.headers['x-sinch-webhook-signature-algorithm'];
    if (algorithm !== undefined && algorithm !== SIGNATURE_ALGORITHM) {
      return 'a signature algorithm other than HmacSHA256';
    }
    const suffix = new TextEncoder().encode(`.${nonce}.${timestamp}`);
    const signed = new Uint8Array(wire.bytes.length + suffix.length);
    signed.set(wire.bytes);
    signed.set(suffix, wire.bytes.length);
    const expected = webhookHmac.hmac('sha256', secret, signed, 'base64');
    return webhookHmac.isEqual(expected, signature)
      ? undefined
      : 'x-sinch-webhook-signature does not match';
  }

  reportsOf(callback: Readonly<Record<string, unknown>>): readonly SmsReport[] {
    const receipt = this._objectOf(callback['message_delivery_report']);
    const identity = this._objectOf(receipt['channel_identity']);
    const messageId = this._textOf(receipt['message_id']);
    const channel = identity['channel'];
    if (messageId === undefined || (channel !== undefined && channel !== 'SMS')) {
      return [];
    }
    const providerStatus = this._textOf(receipt['status']) ?? '';
    const status = STATUSES[providerStatus] ?? 'unknown';
    const to = this._textOf(identity['identity']);
    const reason = this._textOf(this._objectOf(receipt['reason'])['code']);
    const when = Date.parse(
      this._textOf(callback['event_time']) ?? this._textOf(callback['accepted_time']) ?? '',
    );
    return [
      {
        messageId,
        ...(to === undefined ? {} : { to: `+${to.replace(/\D/g, '')}` }),
        status,
        providerStatus,
        ...(status === 'delivered' || reason === undefined ? {} : { reason }),
        ...(Number.isFinite(when) ? { at: new Date(when).toISOString() } : {}),
      },
    ];
  }

  /** A JSON value as an object; an empty one for anything else. */
  private _objectOf(value: unknown): Readonly<Record<string, unknown>> {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
      ? (value as Readonly<Record<string, unknown>>)
      : {};
  }

  /** A text that is not empty. */
  private _textOf(value: unknown): string | undefined {
    return typeof value === 'string' && value !== '' ? value : undefined;
  }
}

/** The SMS channel of Sinch's Conversation API as data. */
export const sinchConversation: SinchConversation = new SinchConversationImpl();
