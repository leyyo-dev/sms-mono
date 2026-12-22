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
  type SmsSettings,
  type WireSms,
  type SmsReport,
  type SmsReportStatus,
  type WireReport,
  type SmsTransport,
} from '@leyyo/sms';
import {
  HttpClient,
  HttpClientCanceledError,
  HttpClientNetworkError,
  HttpClientTimeoutError,
} from '@leyyo/http';
import {
  SMS_CLICKSEND_BASE_URL,
  SmsClicksendConfig,
  type SmsClicksendOptions,
} from './config/clicksend.config.ts';

/** The setup of `SmsClicksend`: `.configure(...)`, `.attach()`. */
export class SmsClicksendSetup extends SmsSetup<SmsClicksend, SmsClicksendOptions> {}

/** One message of ClickSend's answer: its recipient's status, id and parts. */
interface ClicksendMessage {
  readonly status?: unknown;
  readonly message_id?: unknown;
  readonly message_parts?: unknown;
}

/** The envelope of ClickSend's answers, of a send and of an error. */
interface ClicksendAnswer {
  readonly response_code?: unknown;
  readonly data?: { readonly messages?: readonly ClicksendMessage[] } | null;
}

/** The most messages of one call. */
const MAX_MESSAGES = 1000;

/** The status of a message ClickSend took. */
const SUCCESS = 'SUCCESS';

/** An alpha tag of ClickSend: 3 to 11 characters, without spaces. */
const ALPHA_TAG = /^[A-Za-z0-9+]{3,11}$/;

/**
 * The `status_code` of a delivery receipt: 200 passed to the network, 201 received on the handset,
 * 301 failed for good. 300 (a temporary error that ClickSend sends again on its own) and any other
 * code are `unknown`.
 */
const RECEIPT_STATUSES: Readonly<Record<string, SmsReportStatus>> = {
  '200': 'sent',
  '201': 'delivered',
  '301': 'failed',
};

/**
 * ClickSend's codes (`response_code` of the envelope, `status` of a message) that say more than
 * the status.
 */
const CODES: Readonly<Record<string, SmsErrorClass>> = {
  INVALID_CREDENTIALS: SmsAuthenticationError, // a wrong username or API key
  MISSING_CREDENTIALS: SmsAuthenticationError, // no credentials
  ACCOUNT_NOT_ACTIVATED: SmsAuthenticationError, // the account is not activated
  INVALID_SENDER_ID: SmsAuthenticationError, // a sender the account cannot use
  REGISTRATION_NEEDED: SmsAuthenticationError, // the country needs a registered sender
  COUNTRY_NOT_ENABLED: SmsAuthenticationError, // the country is not enabled on the account
  INSUFFICIENT_CREDIT: SmsQuotaError, // no credit left
  THROTTLED: SmsQuotaError, // the same text to the same number a moment ago
  INVALID_RECIPIENT: SmsInvalidNumberError, // an invalid number
  EMPTY_MESSAGE: SmsRejectedError, // an empty body
  TOO_MANY_RECIPIENTS: SmsRejectedError, // too many recipients
  MISSING_REQUIRED_FIELDS: SmsRejectedError, // a required field missing
  INVALID_SCHEDULE: SmsRejectedError, // a wrong schedule
  INTERNAL_ERROR: SmsProviderError, // ClickSend failed
  SOMETHING_IS_WRONG: SmsProviderError, // a generic error of ClickSend
};

/**
 * ClickSend over its REST API v3 (`POST /v3/sms/send`), through `HttpClient` of `@leyyo/http`,
 * without the SDK: a JSON list of messages, one per recipient, in one call, and Basic
 * authentication of the API username and key. `SmsClicksend.configure(SMS_CLICKSEND_CONFIG)` reads
 * `SMS_CLICKSEND_*`, `.configure({ username, apiKey })` takes the options. The application attaches
 * an http-client provider (`@leyyo/http-fetch`).
 *
 * ClickSend answers a status per message, so a recipient it refuses is a refused result.
 * Templates and a validity are refused, tags dropped. Opening makes no call.
 */
export class SmsClicksend extends SmsBase<HttpClient, SmsClicksendOptions> {
  /** The setup of a ClickSend connection; `main` without a name. */
  static create(name?: string): SmsClicksendSetup {
    return new SmsClicksendSetup(
      name,
      (settings, n, _library, hooks) => new SmsClicksend(n, settings, hooks),
      SmsClicksendConfig,
    );
  }

  protected constructor(
    name: string,
    settings: SmsSettings<SmsClicksendOptions, SmsClicksendOptions>,
    hooks: HookSet<SmsHook> | undefined,
  ) {
    super('clicksend', name, settings, undefined, hooks);
  }

  /**
   * The delivery receipt of a delivery report rule with the action `URL` (one receipt per call):
   * checked by the secret of its address (`reportSecret`, the query parameter `secret`), since
   * ClickSend documents no signature. ClickSend's pages name the fields of a receipt but not the
   * form of the call, so a form body and a JSON object are both read. A receipt names no
   * recipient.
   * @see https://developers.clicksend.com/docs/messaging/sms/other/delivery-receipts
   */
  protected override reportsOf(wire: WireReport): readonly SmsReport[] {
    this.checkReportSecret(wire, this.resolved().reportSecret);
    const fields: Readonly<Record<string, unknown>> = wire.body.trimStart().startsWith('{')
      ? this.reportJsonOf(wire)
      : this.reportFormOf(wire);
    const messageId = this._receiptTextOf(fields['message_id']);
    if (messageId === undefined) {
      return [];
    }
    const code = this._receiptTextOf(fields['status_code']) ?? '';
    const reason = this._receiptTextOf(fields['error_code']);
    // Unix seconds.
    const seconds = Number(this._receiptTextOf(fields['timestamp']));
    return [
      {
        messageId,
        status: RECEIPT_STATUSES[code] ?? 'unknown',
        providerStatus: code,
        ...(reason === undefined ? {} : { reason }),
        ...(Number.isInteger(seconds) && seconds > 0
          ? { at: new Date(seconds * 1000).toISOString() }
          : {}),
      },
    ];
  }

  /**
   * The address the driver calls, for the transport policy of `@leyyo/core` (common-1660): an
   * address given in the options; the default one is the provider's `https` address.
   */
  protected override transportOf(options: SmsClicksendOptions): readonly SmsTransport[] {
    return options.baseUrl === undefined ? [] : [{ address: options.baseUrl }];
  }

  /**
   * Creates the client; makes no call.
   * @throws {DeveloperError} `leyyo.sms.clicksend.missing-credentials`.
   */
  protected open(): Promise<HttpClient> {
    const { username, apiKey, baseUrl, callTimeoutMs } = this.resolved();
    if (!username || !apiKey) {
      throw new DeveloperError(
        'leyyo.sms.clicksend.missing-credentials',
        'A ClickSend connection needs the API username and the API key',
        {
          connection: this.name,
          driver: this.tech,
          hint: 'ClickSend takes Basic authentication of the API username and the API key (API Credentials of the dashboard).',
          fix: 'Give SMS_CLICKSEND_USERNAME and SMS_CLICKSEND_API_KEY.',
        },
      );
    }
    const timeoutMs = callTimeoutMs ?? SMS_CALL_TIMEOUT_MS;
    return Promise.resolve(
      new HttpClient({
        ...this.insecureOption(),
        name: 'clicksend',
        baseUrl: baseUrl ?? SMS_CLICKSEND_BASE_URL,
        // A third party: no correlation id, no baggage; only its own credentials.
        shouldSendCorrelationId: false,
        shouldPropagate: false,
        basicAuth: { user: username, password: apiKey },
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
    this._check(wire);
    const messages = wire.to.map((to) => this._messageOf(wire, to));
    const { body } = await native.post<ClicksendAnswer | undefined>(
      'v3/sms/send',
      { messages },
      { signal, retry: false },
    );
    const answered = body?.data?.messages;
    if (!(answered instanceof Array)) {
      // A 200 without messages carries the failure in its envelope.
      throw this._failureOf(body?.response_code, SmsProviderError);
    }
    const results = wire.to.map((to, i) => this._resultOf(to, answered[i]));
    if (results.every((r) => !r.isAccepted)) {
      // Every recipient refused: the class of the first one's status.
      throw this._failureOf(results[0]?.reason, SmsRejectedError);
    }
    return { results };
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
    const answer = e.sensitive['body'];
    const code =
      typeof answer === 'object' && answer !== null && 'response_code' in answer
        ? answer.response_code
        : undefined;
    const byCode = typeof code === 'string' ? CODES[code] : undefined;
    if (byCode !== undefined) {
      return byCode;
    }
    const status = e.params['status'];
    return typeof status === 'number' ? this.classOfStatus(status) : undefined;
  }

  /**
   * What the Send SMS endpoint cannot take, refused before the call.
   * @throws {SmsInvalidError} with the `field`.
   */
  private _check(wire: WireSms): void {
    const refuse = (field: string): never => {
      throw new SmsInvalidError({ connection: this.name, driver: this.tech, op: 'send', field });
    };
    if (wire.template !== undefined) {
      // The send takes a body only; ClickSend's own templates are not mapped.
      refuse('template');
    }
    if (wire.to.length > MAX_MESSAGES) {
      refuse('to');
    }
    if (wire.from?.kind === 'alphanumeric' && !ALPHA_TAG.test(wire.from.value)) {
      refuse('from');
    }
    if (wire.validityMs !== undefined) {
      // A message of ClickSend has no validity.
      refuse('validity');
    }
  }

  /** The message of one recipient: `to`, the sender, `body` and the optional fields. */
  private _messageOf(wire: WireSms, to: string): Record<string, unknown> {
    const { source } = this.resolved();
    const fields: Record<string, unknown> = {
      source,
      from: wire.from?.value,
      body: wire.text,
      to,
      schedule: wire.sendAt === undefined ? undefined : Math.ceil(wire.sendAt.getTime() / 1000),
      custom_string: wire.reference,
    };
    return Object.fromEntries(Object.entries(fields).filter(([, v]) => v !== undefined));
  }

  /** The result of one recipient: `SUCCESS` with its id and parts, else its status as `reason`. */
  private _resultOf(to: string, message: ClicksendMessage | undefined): SmsRecipientResult {
    const status = message?.status;
    if (status !== SUCCESS) {
      return { to, isAccepted: false, reason: typeof status === 'string' ? status : 'UNKNOWN' };
    }
    const id = message?.message_id;
    const parts = Number(message?.message_parts);
    return {
      to,
      isAccepted: true,
      ...(typeof id === 'string' && id !== '' ? { messageId: id } : {}),
      ...(Number.isInteger(parts) && parts > 0 ? { segments: parts } : {}),
    };
  }

  /**
   * A field of a receipt as text: a string or a number; none for an empty one and for `null`
   * (also written out, as a form body does).
   */
  private _receiptTextOf(value: unknown): string | undefined {
    const text = typeof value === 'number' ? String(value) : value;
    return typeof text === 'string' && text !== '' && text !== 'null' ? text : undefined;
  }

  /** The error of a send ClickSend refused, by its code; `fallback` for another one. */
  private _failureOf(code: unknown, fallback: SmsErrorClass): BaseError {
    const cls = (typeof code === 'string' ? CODES[code] : undefined) ?? fallback;
    return new cls({ connection: this.name, driver: this.tech, op: 'send', reason: code });
  }
}
