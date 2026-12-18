import { randomUUID } from 'node:crypto';
import { BaseError, DeveloperError, type HookSet } from '@leyyo/core';
import {
  SMS_CALL_TIMEOUT_MS,
  SmsAuthenticationError,
  SmsBase,
  SmsInvalidError,
  SmsInvalidNumberError,
  SmsProviderError,
  SmsQuotaError,
  SmsRejectedError,
  SmsSetup,
  SmsTimeoutError,
  SmsUnavailableError,
  type SmsDelivery,
  type SmsErrorClass,
  type SmsHook,
  type SmsRecipientResult,
  type SmsReport,
  type SmsReportStatus,
  type SmsSettings,
  type SmsTransport,
  type WireReport,
  type WireSender,
  type WireSms,
} from '@leyyo/sms';
import {
  HttpClient,
  HttpClientCanceledError,
  HttpClientNetworkError,
  HttpClientTimeoutError,
} from '@leyyo/http';
import { SMS_CM_BASE_URL, SmsCmConfig, type SmsCmOptions } from './config/cm.config.ts';

/** The setup of `SmsCm`: `.configure(...)`, `.attach()`. */
export class SmsCmSetup extends SmsSetup<SmsCm, SmsCmOptions> {}

/**
 * The most parts of a text: `maximumNumberOfMessageParts` of every send, the practical maximum
 * CM.com recommends (1,224 GSM-7 or 536 UCS-2 characters); a longer text is refused.
 */
export const SMS_CM_MAX_PARTS = 8;

/** The longest validity CM.com takes: 24 hours, also its default. */
const MAX_VALIDITY_MS = 24 * 60 * 60 * 1000;

/** A minute, the unit of `validity` (`90m`). */
const MINUTE_MS = 60_000;

/** The longest `customGrouping`, which carries the caller's reference. */
const MAX_GROUPING = 100;

/** The code of an answer in which some or every message failed: the messages' own codes tell. */
const SOME_FAILED = 201;

/** The statuses of CM.com's status reports (`status.code`). */
const CM_STATUSES: Readonly<Record<string, SmsReportStatus>> = {
  '0': 'sent', // accepted by the operator
  '1': 'rejected', // rejected by CM.com or the operator
  '2': 'delivered',
  '3': 'failed', // will not be delivered
  '4': 'delivered', // read (not for SMS); read implies delivered
};

/** One message of CM.com's answer: its recipient, status, reference and parts. */
interface CmMessage {
  readonly to?: unknown;
  readonly status?: unknown;
  readonly reference?: unknown;
  readonly parts?: unknown;
  readonly messageErrorCode?: unknown;
}

/** The answer of `POST /v1.0/message`. */
interface CmAnswer {
  readonly errorCode?: unknown;
  readonly messages?: readonly CmMessage[];
}

/**
 * CM.com's error codes (`errorCode` of the request, `messageErrorCode` of a message), the same
 * table for both.
 */
const CODES: Readonly<Partial<Record<string, SmsErrorClass>>> = {
  '101': SmsAuthenticationError, // authentication failed: no account for the token
  '102': SmsQuotaError, // the account's balance is too low
  '103': SmsAuthenticationError, // the product token is incorrect
  '202': SmsRejectedError, // a malformed request
  '203': SmsRejectedError, // the msg array is incorrect
  '301': SmsAuthenticationError, // the sender was not accepted
  '302': SmsInvalidNumberError, // an invalid to field
  '303': SmsInvalidNumberError, // an invalid phone number
  '304': SmsRejectedError, // an invalid body
  '305': SmsRejectedError, // an invalid field
  '307': SmsRejectedError, // the message is too large
  '401': SmsRejectedError, // spam filtered
  '402': SmsRejectedError, // blacklisted
  '403': SmsRejectedError, // rejected
  '500': SmsProviderError, // an internal error of CM.com
  '999': SmsProviderError, // an unknown error of CM.com
};

/**
 * CM.com over its Business Messaging API (`POST /v1.0/message`), through `HttpClient` of
 * `@leyyo/http`, without the SDK: one message with every recipient in `to`, on the SMS channel
 * only (`allowedChannels: ['SMS']`), authenticated with the product token in the header
 * `X-CM-PRODUCTTOKEN` (the client's `signer`). `SmsCm.configure(SMS_CM_CONFIG)` reads `SMS_CM_*`,
 * `.configure({ productToken })` takes the options. The application attaches an http-client
 * provider (`@leyyo/http-fetch`).
 *
 * CM.com answers a status and the parts per recipient, and no id of its own: the driver gives
 * every send a reference of its own (32 hex digits), the `messageId` of the send and of its status
 * reports. Templates and send times are refused, tags dropped; the caller's reference goes as
 * `customGrouping`. Opening makes no call.
 */
export class SmsCm extends SmsBase<HttpClient, SmsCmOptions> {
  /** The setup of a CM.com connection; `main` without a name. */
  static create(name?: string): SmsCmSetup {
    return new SmsCmSetup(
      name,
      (settings, n, _library, hooks) => new SmsCm(n, settings, hooks),
      SmsCmConfig,
    );
  }

  protected constructor(
    name: string,
    settings: SmsSettings<SmsCmOptions, SmsCmOptions>,
    hooks: HookSet<SmsHook> | undefined,
  ) {
    super('cm', name, settings, undefined, hooks);
  }

  /**
   * The status reports of the JSON webhook (`{ messages: { msg } }`), checked by the secret of its
   * address (`reportSecret`, the query parameter `secret`), since CM.com signs no report. The
   * `messageId` is `reference`, the driver's reference of the send; `status.errorCode` is the
   * reason. The times are on the wall clock of CET/CEST without an offset, so they are left out.
   * @see https://developers.cm.com/messaging/docs/incoming-status-report
   */
  protected override reportsOf(wire: WireReport): readonly SmsReport[] {
    this.checkReportSecret(wire, this.resolved().reportSecret);
    const messages = this.reportJsonOf(wire)['messages'];
    const msg =
      typeof messages === 'object' && messages !== null && 'msg' in messages
        ? messages.msg
        : undefined;
    if (typeof msg !== 'object' || msg === null) {
      throw this.refuseReport('a body without messages.msg');
    }
    const items: readonly unknown[] = Array.isArray(msg) ? msg : [msg];
    return items.flatMap((r: unknown): SmsReport[] => {
      const item = (typeof r === 'object' && r !== null ? r : {}) as Record<string, unknown>;
      const status = (
        typeof item['status'] === 'object' && item['status'] !== null ? item['status'] : {}
      ) as Record<string, unknown>;
      const messageId = item['reference'];
      if (typeof messageId !== 'string' || messageId === '') {
        return [];
      }
      const code = this._textOf(status['code']) ?? '';
      const reported = CM_STATUSES[code] ?? 'unknown';
      const reason = this._textOf(status['errorCode']) ?? this._textOf(status['errorDescription']);
      const to = this._textOf(item['to']);
      return [
        {
          messageId,
          ...(to === undefined ? {} : { to: this._e164Of(to) }),
          status: reported,
          providerStatus: code,
          ...(reported === 'delivered' || reported === 'sent' || reason === undefined
            ? {}
            : { reason }),
        },
      ];
    });
  }

  /**
   * The address the driver calls, for the transport policy of `@leyyo/core` (common-1660): an
   * address given in the options; the default one is the provider's `https` address.
   */
  protected override transportOf(options: SmsCmOptions): readonly SmsTransport[] {
    return options.baseUrl === undefined ? [] : [{ address: options.baseUrl }];
  }

  /**
   * Creates the client; makes no call.
   * @throws {DeveloperError} `leyyo.sms.cm.missing-product-token`.
   */
  protected open(): Promise<HttpClient> {
    const { productToken, baseUrl, callTimeoutMs } = this.resolved();
    if (productToken.trim() === '') {
      throw new DeveloperError(
        'leyyo.sms.cm.missing-product-token',
        'A CM.com connection needs the product token of the account',
        {
          connection: this.name,
          driver: this.tech,
          hint: 'CM.com authenticates every send by the product token of the account, sent in the X-CM-PRODUCTTOKEN header.',
          fix: 'Give SMS_CM_PRODUCT_TOKEN, the product token (with its hyphens) shown in the Channels app of CM.com.',
        },
      );
    }
    const timeoutMs = callTimeoutMs ?? SMS_CALL_TIMEOUT_MS;
    return Promise.resolve(
      new HttpClient({
        ...this.insecureOption(),
        name: 'cm',
        baseUrl: baseUrl ?? SMS_CM_BASE_URL,
        // A third party: no correlation id, no baggage; only its own token.
        shouldSendCorrelationId: false,
        shouldPropagate: false,
        signer: () => ({ 'X-CM-PRODUCTTOKEN': productToken }),
        // 0 leaves the time to the client's provider.
        ...(timeoutMs === 0 ? {} : { timeoutMs }),
      }),
    );
  }

  protected disconnect(): Promise<void> {
    // The client holds no connection of its own.
    return Promise.resolve();
  }

  protected async deliver(
    native: HttpClient,
    wire: WireSms,
    signal: AbortSignal,
  ): Promise<SmsDelivery> {
    const from = this._check(wire);
    // CM.com answers no id: the driver's own reference ties the send to its status reports.
    const reference = randomUUID().replace(/-/g, '');
    const { body } = await native.post<CmAnswer | undefined>(
      'v1.0/message',
      this._requestOf(wire, from, reference),
      { signal, retry: false },
    );
    const answered = body?.messages;
    if (!(answered instanceof Array) || answered.length === 0) {
      const cls = CODES[this._textOf(body?.errorCode) ?? ''];
      throw new (cls ?? SmsProviderError)({ connection: this.name, driver: this.tech, op: 'send' });
    }
    const results = wire.to.map((to, i) => this._resultOf(to, this._messageFor(answered, to, i)));
    if (results.every((r) => !r.isAccepted)) {
      // Every recipient rejected: the class of the first one's code.
      const reason = results[0]?.reason;
      const cls = (reason === undefined ? undefined : CODES[reason]) ?? SmsRejectedError;
      throw new cls({ connection: this.name, driver: this.tech, op: 'send', reason });
    }
    return { batchId: reference, results };
  }

  protected errorClassOf(e: unknown): SmsErrorClass | undefined {
    // The signal of the send ran out, or the client's own limit.
    if (e instanceof HttpClientTimeoutError || e instanceof HttpClientCanceledError) {
      return SmsTimeoutError;
    }
    if (e instanceof HttpClientNetworkError) {
      return SmsUnavailableError;
    }
    if (!(e instanceof BaseError)) {
      return undefined;
    }
    const code = this._codeOf(e.sensitive['body']);
    const byCode = code === undefined ? undefined : CODES[code];
    if (byCode !== undefined) {
      return byCode;
    }
    const status = e.params['status'];
    return typeof status === 'number' ? this.classOfStatus(status) : undefined;
  }

  /** CM.com's code of an error answer (`101`, `303`), the `reason` of the mapped class. */
  protected override errorReasonOf(e: unknown): string | undefined {
    return e instanceof BaseError ? this._codeOf(e.sensitive['body']) : undefined;
  }

  /**
   * What the API cannot take, refused before the call; answers the sender.
   * @throws {SmsInvalidError} with the `field`.
   */
  private _check(wire: WireSms): WireSender {
    const refuse = (field: string): never => {
      throw new SmsInvalidError({ connection: this.name, driver: this.tech, op: 'send', field });
    };
    if (wire.template !== undefined) {
      // The SMS channel sends a text; CM.com's templates belong to other channels (WhatsApp).
      refuse('template');
    }
    if ((wire.counted?.segments ?? 0) > SMS_CM_MAX_PARTS) {
      refuse('text');
    }
    if (wire.sendAt !== undefined) {
      // The API has no send time.
      refuse('send-at');
    }
    if (wire.validityMs !== undefined && wire.validityMs > MAX_VALIDITY_MS) {
      refuse('validity');
    }
    const { from } = wire;
    // CM.com needs a sender in every message (a missing FROM is an error of the message).
    return from ?? refuse('from');
  }

  /** The request: one message to every recipient, on the SMS channel only. */
  private _requestOf(wire: WireSms, from: WireSender, reference: string): Record<string, unknown> {
    const { validityMs } = wire;
    const grouping = wire.reference;
    return {
      messages: {
        msg: [
          {
            from: from.kind === 'phone' ? this._numberOf(from.value) : from.value,
            to: wire.to.map((to) => ({ number: this._numberOf(to) })),
            body: { type: 'auto', content: wire.text ?? '' },
            reference,
            allowedChannels: ['SMS'],
            minimumNumberOfMessageParts: 1,
            maximumNumberOfMessageParts: SMS_CM_MAX_PARTS,
            ...(validityMs === undefined
              ? {}
              : { validity: `${String(Math.max(Math.ceil(validityMs / MINUTE_MS), 1))}m` }),
            ...(grouping === undefined || grouping.length > MAX_GROUPING
              ? {}
              : { customGrouping: grouping }),
          },
        ],
      },
    };
  }

  /** The answered message of a recipient: by its number, else at its position. */
  private _messageFor(
    answered: readonly CmMessage[],
    to: string,
    index: number,
  ): CmMessage | undefined {
    const number = this._numberOf(to);
    return (
      answered.find((m) => typeof m.to === 'string' && this._numberOf(m.to) === number) ??
      answered[index]
    );
  }

  /**
   * The result of one recipient: refused for a status other than `Accepted`, with its
   * `messageErrorCode` as `reason`, else its parts.
   */
  private _resultOf(to: string, message: CmMessage | undefined): SmsRecipientResult {
    if (message?.status !== 'Accepted') {
      const reason =
        this._textOf(message?.messageErrorCode) ?? this._textOf(message?.status) ?? 'Rejected';
      return { to, isAccepted: false, reason };
    }
    const parts = Number(message.parts);
    return {
      to,
      isAccepted: true,
      ...(Number.isInteger(parts) && parts > 0 ? { segments: parts } : {}),
    };
  }

  /**
   * The code of an error answer: `errorCode`, or for `201` (some messages failed) the
   * `messageErrorCode` of its first rejected message.
   */
  private _codeOf(answer: unknown): string | undefined {
    if (typeof answer !== 'object' || answer === null) {
      return undefined;
    }
    const { errorCode, messages } = answer as CmAnswer;
    const code = this._textOf(errorCode);
    if (code !== String(SOME_FAILED) || !(messages instanceof Array)) {
      return code;
    }
    const rejected = messages.find((m) => m.status !== 'Accepted');
    return this._textOf(rejected?.messageErrorCode) ?? code;
  }

  /** A number in CM.com's form: `00`, the country code and the number, digits only. */
  private _numberOf(value: string): string {
    const digits = value.replace(/\D/g, '');
    return value.startsWith('00') ? digits : `00${digits}`;
  }

  /** A number of a report in E.164 (`0044...`, `44...` or `+44...`). */
  private _e164Of(value: string): string {
    const digits = value.replace(/\D/g, '');
    return `+${digits.startsWith('00') ? digits.slice(2) : digits}`;
  }

  /** A code or a text as a string; `undefined` for none or an empty one. */
  private _textOf(value: unknown): string | undefined {
    if (typeof value === 'number' && Number.isFinite(value)) {
      return String(value);
    }
    return typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined;
  }
}
