import { BaseError, DeveloperError, type HookSet } from '@leyyo/core';
import {
  SMS_CALL_TIMEOUT_MS,
  SmsBase,
  SmsInvalidError,
  SmsProviderError,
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
  type WireSms,
} from '@leyyo/sms';
import {
  HttpClient,
  HttpClientCanceledError,
  HttpClientNetworkError,
  HttpClientTimeoutError,
} from '@leyyo/http';
import {
  SMS_SMSGATEWAYHUB_BASE_URL,
  SmsSmsgatewayhubConfig,
  type SmsSmsgatewayhubOptions,
} from './config/smsgatewayhub.config.ts';
import {
  CHANNELS,
  CODES,
  DCS_GSM,
  DCS_UNICODE,
  HEADER,
  SMS_SMSGATEWAYHUB_MAX_RECIPIENTS,
  SMSGATEWAYHUB_STATUSES,
  SUCCESS,
} from './constants.ts';

/** The setup of `SmsSmsgatewayhub`: `.configure(...)`, `.attach()`. */
export class SmsSmsgatewayhubSetup extends SmsSetup<SmsSmsgatewayhub, SmsSmsgatewayhubOptions> {}

/** The reason of a recipient whose outcome the answer does not say. */
const NOT_ANSWERED = 'not-answered';

/** The statuses of a report that need no reason. */
const ON_THE_WAY: readonly SmsReportStatus[] = ['queued', 'sent', 'delivered'];

/** An object of an answer, its fields unread. */
type Fields = Readonly<Record<string, unknown>>;

/**
 * SMSGatewayHub (India) over its SMS API (`POST /api/mt/SendSMS`), through `HttpClient` of
 * `@leyyo/http`, without an SDK: one JSON request to at most 100 recipients, the API key of the
 * account in the body. `SmsSmsgatewayhub.configure(SMS_SMSGATEWAYHUB_CONFIG)` reads
 * `SMS_SMSGATEWAYHUB_*`, `.configure({ apiKey, from, entityId, dltTemplateId })` takes the options.
 * The application attaches an http-client provider (`@leyyo/http-fetch`).
 *
 * SMS only: no voice, WhatsApp, RCS or e-mail. To India every text matches the DLT template of the
 * connection. Templates, a send time and a validity are refused, a reference and tags dropped.
 * Neither opening nor `ping` makes a call: the balance is read only with the key in the address.
 */
export class SmsSmsgatewayhub extends SmsBase<HttpClient, SmsSmsgatewayhubOptions> {
  /** The setup of an SMSGatewayHub connection; `main` without a name. */
  static create(name?: string): SmsSmsgatewayhubSetup {
    return new SmsSmsgatewayhubSetup(
      name,
      (settings, n, _library, hooks) => new SmsSmsgatewayhub(n, settings, hooks),
      SmsSmsgatewayhubConfig,
    );
  }

  protected constructor(
    name: string,
    settings: SmsSettings<SmsSmsgatewayhubOptions, SmsSmsgatewayhubOptions>,
    hooks: HookSet<SmsHook> | undefined,
  ) {
    super('smsgatewayhub', name, settings, undefined, hooks);
  }

  /**
   * A webhook event (a JSON object with `mobile`, `message_id`, `status` and `time`), checked by
   * the secret of its address (`reportSecret`, the query parameter `secret`), since SMSGatewayHub
   * documents no signature. `time` has no time zone, so it is left out.
   * @see https://www.smsgatewayhub.com/blog/what-are-webhooks-how-they-work-with-smsgatewayhub
   */
  protected override reportsOf(wire: WireReport): readonly SmsReport[] {
    this.checkReportSecret(wire, this.resolved().reportSecret);
    const event = this.reportJsonOf(wire);
    const messageId = this._textOf(event['message_id']);
    const providerStatus = this._textOf(event['status']);
    if (messageId === undefined || providerStatus === undefined) {
      // An incoming message has no status.
      return [];
    }
    const status =
      SMSGATEWAYHUB_STATUSES[providerStatus.toLowerCase().replace(/[^a-z]/g, '')] ?? 'unknown';
    const mobile = this._numberOf(this._textOf(event['mobile']) ?? '');
    return [
      {
        messageId,
        // The documented event has 10 digits, without a country; only a whole number is given on.
        ...(/^91\d{10}$/.test(mobile) ? { to: `+${mobile}` } : {}),
        status,
        providerStatus,
        ...(ON_THE_WAY.includes(status) ? {} : { reason: providerStatus }),
      },
    ];
  }

  /**
   * The address the driver calls, for the transport policy of `@leyyo/core` (common-1660): an
   * address given in the options; the default one is the provider's `https` address.
   */
  protected override transportOf(options: SmsSmsgatewayhubOptions): readonly SmsTransport[] {
    return options.baseUrl === undefined ? [] : [{ address: options.baseUrl }];
  }

  /**
   * Creates the client; makes no call.
   * @throws {DeveloperError} `leyyo.sms.smsgatewayhub.missing-api-key`,
   * `leyyo.sms.smsgatewayhub.missing-dlt`.
   */
  protected open(): Promise<HttpClient> {
    const { apiKey, channel, entityId, dltTemplateId, baseUrl, callTimeoutMs } = this.resolved();
    if (this._textOf(apiKey) === undefined) {
      throw new DeveloperError(
        'leyyo.sms.smsgatewayhub.missing-api-key',
        'An SMSGatewayHub connection needs the API key of the account',
        {
          connection: this.name,
          driver: this.tech,
          hint: 'SMSGatewayHub takes the API key of the account in the body of every send; it is shown under "API Settings" of the panel.',
          fix: 'Give SMS_SMSGATEWAYHUB_API_KEY, the API key of the SMSGatewayHub account.',
        },
      );
    }
    if (
      channel !== 'international' &&
      (this._textOf(entityId) === undefined || this._textOf(dltTemplateId) === undefined)
    ) {
      throw new DeveloperError(
        'leyyo.sms.smsgatewayhub.missing-dlt',
        'An SMSGatewayHub connection to India needs its DLT entity and template',
        {
          connection: this.name,
          driver: this.tech,
          hint: 'The operators of India check every message against the DLT registration, so each send carries the Principal Entity ID and the id of the content template its text matches; only the channel international needs neither.',
          fix: 'Give SMS_SMSGATEWAYHUB_ENTITY_ID and SMS_SMSGATEWAYHUB_DLT_TEMPLATE_ID, or SMS_SMSGATEWAYHUB_CHANNEL=international for a connection that sends to other countries.',
        },
      );
    }
    const timeoutMs = callTimeoutMs ?? SMS_CALL_TIMEOUT_MS;
    return Promise.resolve(
      new HttpClient({
        ...this.insecureOption(),
        name: 'smsgatewayhub',
        baseUrl: baseUrl ?? SMS_SMSGATEWAYHUB_BASE_URL,
        // A third party: no correlation id, no baggage.
        audience: 'external',
        shouldSendCorrelationId: false,
        shouldPropagate: false,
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
    const { body } = await native.post('api/mt/SendSMS', this._bodyOf(wire), {
      signal,
      retry: false,
    });
    const answer = this._fieldsOf(this._parsedOf(body));
    if (this._codeOf(answer) !== SUCCESS) {
      throw this._failureOf(answer);
    }
    const batchId = this._textOf(answer['JobId']);
    return {
      ...(batchId === undefined ? {} : { batchId }),
      results: this._resultsOf(wire, answer),
    };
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
    const byCode = CODES[this._codeOf(e.sensitive['body']) ?? ''];
    if (byCode !== undefined) {
      return byCode;
    }
    const status = e.params['status'];
    return typeof status === 'number' ? this.classOfStatus(status) : undefined;
  }

  /** SMSGatewayHub's `ErrorCode` (`024`). */
  protected override errorReasonOf(e: unknown): string | undefined {
    const code = e instanceof BaseError ? this._codeOf(e.sensitive['body']) : undefined;
    return code === SUCCESS ? undefined : code;
  }

  /**
   * What the API cannot take, refused before the call; answers the sender.
   * @throws {SmsInvalidError} with the `field`.
   */
  private _checkedSender(wire: WireSms, isIndia: boolean): string {
    const { from } = wire;
    if (wire.template !== undefined) {
      // A DLT template checks the text, it does not make it.
      this._refuse('template');
    }
    if (from === undefined || from.kind === 'phone' || (isIndia && !HEADER.test(from.value))) {
      return this._refuse('from');
    }
    if (wire.to.length > SMS_SMSGATEWAYHUB_MAX_RECIPIENTS) {
      this._refuse('to');
    }
    if (wire.sendAt !== undefined) {
      // `schedtime` is documented only for the GET call, which has the key in the address.
      this._refuse('send-at');
    }
    if (wire.validityMs !== undefined) {
      this._refuse('validity');
    }
    return from.value;
  }

  /**
   * The body of a send: the account with the sender and the coding, and one message per recipient.
   * @throws {SmsInvalidError} with the `field`, for what the API cannot take.
   */
  private _bodyOf(wire: WireSms): Record<string, unknown> {
    const { apiKey, channel = 'transactional', entityId, dltTemplateId, route } = this.resolved();
    const isIndia = channel !== 'international';
    const sender = this._checkedSender(wire, isIndia);
    const routeId = this._textOf(route);
    return {
      Account: {
        APIkey: apiKey.trim(),
        SenderId: sender,
        Channel: CHANNELS[channel],
        DCS: wire.counted?.encoding === 'ucs-2' ? DCS_UNICODE : DCS_GSM,
        ...(isIndia ? { EntityId: this._textOf(entityId) } : {}),
        ...(routeId === undefined ? {} : { Route: routeId }),
      },
      Messages: wire.to.map((to) => ({
        Text: wire.text ?? '',
        ...(isIndia ? { DLTTemplateId: this._textOf(dltTemplateId) } : {}),
        Number: this._numberOf(to),
      })),
    };
  }

  /** @throws {SmsInvalidError} with the `field`, before the call. */
  private _refuse(field: string): never {
    throw new SmsInvalidError({ connection: this.name, driver: this.tech, op: 'send', field });
  }

  /**
   * The result of every recipient, by its number: its `MessageId`, else `not-answered`.
   * @throws {SmsProviderError} when no recipient has one (the messages may have been sent).
   */
  private _resultsOf(wire: WireSms, answer: Fields): readonly SmsRecipientResult[] {
    const entries = this._entriesOf(answer);
    const results = wire.to.map((to): SmsRecipientResult => {
      const own = entries.find(
        (i) =>
          this._numberOf(this._textOf(i['Number']) ?? '') === this._numberOf(to) &&
          this._textOf(i['MessageId']) !== undefined,
      );
      const messageId = this._textOf(own?.['MessageId']);
      return messageId === undefined
        ? { to, isAccepted: false, reason: NOT_ANSWERED }
        : { to, isAccepted: true, messageId };
    });
    if (results.every((r) => !r.isAccepted)) {
      throw this._errorOf(SmsProviderError, NOT_ANSWERED, answer);
    }
    return results;
  }

  /** The entries of `MessageData`. */
  private _entriesOf(answer: Fields): readonly Fields[] {
    const list = answer['MessageData'];
    return (Array.isArray(list) ? list : []).map((i) => this._fieldsOf(i));
  }

  /**
   * The error of a request that was not taken (with a `200`): the class of its code,
   * `SmsProviderError` for an unknown one, or when a recipient got a message id all the same.
   */
  private _failureOf(answer: Fields): BaseError {
    const code = this._codeOf(answer);
    const hasId = this._entriesOf(answer).some((i) => this._textOf(i['MessageId']) !== undefined);
    const cls = hasId ? undefined : CODES[code ?? ''];
    return this._errorOf(cls ?? SmsProviderError, code ?? NOT_ANSWERED, answer);
  }

  /** An error of a send; the answer, which may hold a number, only in its sensitive params. */
  private _errorOf(cls: SmsErrorClass, reason: string, answer: unknown): BaseError {
    return new cls({
      connection: this.name,
      driver: this.tech,
      op: 'send',
      reason,
      $sensitive: { body: answer },
    });
  }

  /**
   * The `ErrorCode` of an answer in its three digits (`0` is `000`), whatever form its body came
   * in.
   */
  private _codeOf(answer: unknown): string | undefined {
    const code = this._textOf(this._fieldsOf(this._parsedOf(answer))['ErrorCode']);
    return code !== undefined && /^\d{1,6}$/.test(code) ? code.padStart(3, '0') : undefined;
  }

  /** The JSON of a text or bytes body (an answer of another content type); else as it is. */
  private _parsedOf(answer: unknown): unknown {
    const text = answer instanceof Uint8Array ? new TextDecoder().decode(answer) : answer;
    if (typeof text !== 'string') {
      return text;
    }
    try {
      return JSON.parse(text) as unknown;
    } catch {
      return undefined;
    }
  }

  /** An object's fields; none for anything else. */
  private _fieldsOf(value: unknown): Fields {
    return typeof value === 'object' && value !== null ? (value as Fields) : {};
  }

  /** A number or a text that is not empty, as text. */
  private _textOf(value: unknown): string | undefined {
    const text = typeof value === 'number' ? String(value) : value;
    return typeof text === 'string' && text.trim() !== '' ? text.trim() : undefined;
  }

  /** A number as SMSGatewayHub takes it: with the country code, without `+` (`91…`). */
  private _numberOf(to: string): string {
    return to.replace(/^\+/, '');
  }
}
