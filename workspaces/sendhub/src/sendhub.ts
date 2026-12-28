import { BaseError, DeveloperError, type HookSet } from '@leyyo/core';
import {
  SMS_CALL_TIMEOUT_MS,
  SmsBase,
  SmsInvalidError,
  SmsProviderError,
  SmsQuotaError,
  SmsSetup,
  SmsTimeoutError,
  SmsUnavailableError,
  type SmsDelivery,
  type SmsErrorClass,
  type SmsHook,
  type SmsRecipientResult,
  type SmsSettings,
  type SmsTransport,
  type WireSms,
} from '@leyyo/sms';
import {
  HttpClient,
  HttpClientCanceledError,
  HttpClientNetworkError,
  HttpClientTimeoutError,
} from '@leyyo/http';
import {
  SMS_SENDHUB_BASE_URL,
  SmsSendhubConfig,
  type SmsSendhubOptions,
} from './config/sendhub.config.ts';

/** The setup of `SmsSendhub`: `.configure(...)`, `.attach()`. */
export class SmsSendhubSetup extends SmsSetup<SmsSendhub, SmsSendhubOptions> {}

/** The longest text, in characters. */
export const SMS_SENDHUB_MAX_TEXT_LENGTH = 1600;

/** A number SendHub takes: E.164 of the country code 1. */
const NUMBER = /^\+1\d{10}$/;

/** SendHub's own status: the API limit of the plan, or a plan without the API. */
const PLAN_LIMIT = 420;

/** The reason of an answer that does not say what became of the recipient. */
const NOT_ANSWERED = 'not-answered';

/** An answer of the API, or an object in it. */
type Answer = Readonly<Record<string, unknown>>;

/**
 * SendHub over its API v1 (`POST /v1/messages`), through `HttpClient` of `@leyyo/http`, without an
 * SDK: JSON, Basic of the username and the API key of a line.
 * `SmsSendhub.configure(SMS_SENDHUB_CONFIG)` reads `SMS_SENDHUB_*`,
 * `.configure({ username, apiKey })` takes the options. The application attaches an http-client
 * provider (`@leyyo/http-fetch`).
 *
 * SMS only: no attachment is ever sent. The recipients are phone numbers with the country code 1,
 * one per call (`deliverEach`), so each gets a message id of its own. Senders, templates and
 * validities are refused, a reference and tags dropped. Opening makes no call, and there is no
 * `ping`: every call counts against the monthly API limit of the plan. SendHub documents no delivery
 * reports.
 */
export class SmsSendhub extends SmsBase<HttpClient, SmsSendhubOptions> {
  /** The setup of a SendHub connection; `main` without a name. */
  static create(name?: string): SmsSendhubSetup {
    return new SmsSendhubSetup(
      name,
      (settings, n, _library, hooks) => new SmsSendhub(n, settings, hooks),
      SmsSendhubConfig,
    );
  }

  protected constructor(
    name: string,
    settings: SmsSettings<SmsSendhubOptions, SmsSendhubOptions>,
    hooks: HookSet<SmsHook> | undefined,
  ) {
    super('sendhub', name, settings, undefined, hooks);
  }

  /**
   * The address the driver calls, for the transport policy of `@leyyo/core` (common-1660): an
   * address given in the options; the default one is the provider's `https` address.
   */
  protected override transportOf(options: SmsSendhubOptions): readonly SmsTransport[] {
    return options.baseUrl === undefined ? [] : [{ address: options.baseUrl }];
  }

  /**
   * Creates the client; makes no call.
   * @throws {DeveloperError} `leyyo.sms.sendhub.missing-credentials`.
   */
  protected open(): Promise<HttpClient> {
    const { username, apiKey, baseUrl, callTimeoutMs } = this.resolved();
    if (!username || username.trim() === '' || !apiKey || apiKey.trim() === '') {
      throw new DeveloperError(
        'leyyo.sms.sendhub.missing-credentials',
        'A SendHub connection needs the username and the API key of a line',
        {
          connection: this.name,
          driver: this.tech,
          hint: 'SendHub takes the username and the API key of a line as Basic of every call; both are on its "My Settings" page.',
          fix: 'Give SMS_SENDHUB_USERNAME and SMS_SENDHUB_API_KEY.',
        },
      );
    }
    const timeoutMs = callTimeoutMs ?? SMS_CALL_TIMEOUT_MS;
    return Promise.resolve(
      new HttpClient({
        ...this.insecureOption(),
        name: 'sendhub',
        baseUrl: baseUrl ?? SMS_SENDHUB_BASE_URL,
        // A third party: no correlation id, no baggage; only its own credentials.
        audience: 'external',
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
    const { sendAt, text = '' } = wire;
    const scheduled = sendAt === undefined ? {} : { scheduled_at: this._scheduledAtOf(sendAt) };
    return this.deliverEach(wire, signal, async (to, each) => {
      const { body } = await native.post(
        'v1/messages',
        { contacts: [to], text, ...scheduled },
        { signal: each, retry: false },
      );
      return this._resultOf(to, this._jsonOf(body));
    });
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
    const status = this._statusOf(this._jsonOf(e.sensitive['body'])) ?? e.params['status'];
    return typeof status === 'number' ? this._classOf(status) : undefined;
  }

  /** `420`, SendHub's own status; none for the statuses of HTTP. */
  protected override errorReasonOf(e: unknown): string | undefined {
    return e instanceof BaseError && e.params['status'] === PLAN_LIMIT
      ? String(PLAN_LIMIT)
      : undefined;
  }

  /**
   * What the API cannot take, refused before the call.
   * @throws {SmsInvalidError} with the `field`.
   */
  private _check(wire: WireSms): void {
    const refuse = (field: string): never => {
      throw new SmsInvalidError({ connection: this.name, driver: this.tech, op: 'send', field });
    };
    if (wire.template !== undefined) {
      // The API has no templates.
      refuse('template');
    }
    if (wire.from !== undefined) {
      // A message goes from the number of the line; the request has no sender.
      refuse('from');
    }
    if (!wire.to.every((to) => NUMBER.test(to))) {
      refuse('to');
    }
    if ((wire.text ?? '').length > SMS_SENDHUB_MAX_TEXT_LENGTH) {
      refuse('text');
    }
    if (wire.validityMs !== undefined) {
      // The request has no validity.
      refuse('validity');
    }
  }

  /** A time as `scheduled_at` takes it: `2022-04-13T15:29:40+0000`, in UTC, rounded up. */
  private _scheduledAtOf(sendAt: Date): string {
    const time = new Date(Math.ceil(sendAt.getTime() / 1000) * 1000);
    return `${time.toISOString().slice(0, 19)}+0000`;
  }

  /**
   * The result of the one number of a call: the `message_id`, when the answer names the number.
   * @throws {SmsProviderError} for an answer without them: the message may have gone; the class of
   * its `status` for an error in a `200`.
   */
  private _resultOf(to: string, answer: Answer | undefined): SmsRecipientResult {
    const messageId = this._textOf(answer?.['message_id']);
    const contacts = answer?.['contacts'];
    const isNamed =
      Array.isArray(contacts) &&
      contacts.some((c: unknown) => this._textOf(this._jsonOf(c)?.['number']) === to);
    if (messageId !== undefined && isNamed) {
      return { to, isAccepted: true, messageId };
    }
    const status = messageId === undefined ? this._statusOf(answer) : undefined;
    const cls = status === undefined ? SmsProviderError : this._classOf(status);
    throw new cls({
      connection: this.name,
      driver: this.tech,
      op: 'send',
      reason: status === undefined ? NOT_ANSWERED : String(status),
      $sensitive: { body: answer },
    });
  }

  /** The class of a status: SendHub's `420` first. */
  private _classOf(status: number): SmsErrorClass {
    return status === PLAN_LIMIT ? SmsQuotaError : this.classOfStatus(status);
  }

  /** The `status` of an error answer (`{ error, status }`): a status of an error only. */
  private _statusOf(answer: Answer | undefined): number | undefined {
    const status = answer?.['error'] === undefined ? undefined : answer['status'];
    return typeof status === 'number' && status >= 400 && status < 600 ? status : undefined;
  }

  /** A JSON answer as an object, whatever its content type made of it; `undefined` for none. */
  private _jsonOf(body: unknown): Answer | undefined {
    let value = body instanceof Uint8Array ? new TextDecoder().decode(body) : body;
    if (typeof value === 'string') {
      try {
        value = JSON.parse(value) as unknown;
      } catch {
        return undefined;
      }
    }
    return typeof value === 'object' && value !== null ? (value as Answer) : undefined;
  }

  /** A number or a text that is not empty, as text. */
  private _textOf(value: unknown): string | undefined {
    const text = typeof value === 'number' ? String(value) : value;
    return typeof text === 'string' && text.trim() !== '' ? text.trim() : undefined;
  }
}
