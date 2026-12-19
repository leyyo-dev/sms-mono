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
  type WireSms,
} from '@leyyo/sms';
import { webhookHmac } from '@leyyo/webhook-signature';
import {
  HttpClient,
  HttpClientCanceledError,
  HttpClientNetworkError,
  HttpClientTimeoutError,
} from '@leyyo/http';
import {
  SMS_MESSENTE_BASE_URL,
  SmsMessenteConfig,
  type SmsMessenteOptions,
} from './config/messente.config.ts';

/** The setup of `SmsMessente`: `.configure(...)`, `.attach()`. */
export class SmsMessenteSetup extends SmsSetup<SmsMessente, SmsMessenteOptions> {}

/** The path of the Omnichannel API's send. */
const PATH = 'v1/omnimessage';

/** A minute, the unit of `validity`. */
const MINUTE_MS = 60_000;

/** The values of the options that Messente takes from a list. */
const TEXT_STORES = ['plaintext', 'sha256', 'nostore'];
const PRIORITIES = ['low', 'regular', 'high'];

/** The statuses of Messente's delivery reports. */
const MESSENTE_STATUSES: Readonly<Record<string, SmsReportStatus>> = {
  ACK: 'sent', // the operator accepted the message for delivery
  ACCEPTD: 'sent', // accepted, in the operator's delivery queue
  DELIVRD: 'delivered',
  SEEN: 'delivered', // seen implies delivered
  UNDELIV: 'failed',
  FAILED: 'failed',
  DELETED: 'failed', // a scheduled message that was cancelled
  REJECTD: 'rejected',
  NACK: 'rejected',
  EXPIRED: 'expired',
  UNKNOWN: 'unknown',
};

/** One entry of `messages` of the answer of `POST /v1/omnimessage`. */
interface MessenteMessage {
  readonly channel?: unknown;
  readonly message_id?: unknown;
}

/** The answer of `POST /v1/omnimessage`. */
interface MessenteAnswer {
  readonly messages?: unknown;
  readonly omnimessage_id?: unknown;
}

/** One entry of `errors` of an error answer. */
interface MessenteErrorItem {
  readonly code?: unknown;
  readonly source?: unknown;
  readonly detail?: unknown;
}

/**
 * Messente's error codes (`errors[].code`); `105` (invalid data) is refined by its `source`.
 */
const CODES: Readonly<Partial<Record<string, SmsErrorClass>>> = {
  '101': SmsProviderError, // not found: an address the driver should not call
  '102': SmsAuthenticationError, // forbidden
  '103': SmsAuthenticationError, // unauthorized
  '104': SmsProviderError, // an internal error of Messente
  '105': SmsRejectedError, // invalid data
  '106': SmsRejectedError, // missing data
  '107': SmsProviderError, // method not allowed: a mistake of the driver, not of the message
};

/**
 * Messente over its Omnichannel API (`POST /v1/omnimessage`), restricted to the SMS channel,
 * through `HttpClient` of `@leyyo/http`, without the SDK: a JSON body, Basic authentication of the
 * username and password of an API key. `SmsMessente.configure(SMS_MESSENTE_CONFIG)` reads
 * `SMS_MESSENTE_*`, `.configure({ username, password })` takes the options. The application
 * attaches an http-client provider (`@leyyo/http-fetch`).
 *
 * An omnimessage has one recipient (`to`), so a message to several goes as several calls
 * (`deliverEach`). Templates are refused, references and tags dropped. Opening makes no call.
 */
export class SmsMessente extends SmsBase<HttpClient, SmsMessenteOptions> {
  /** The setup of a Messente connection; `main` without a name. */
  static create(name?: string): SmsMessenteSetup {
    return new SmsMessenteSetup(
      name,
      (settings, n, _library, hooks) => new SmsMessente(n, settings, hooks),
      SmsMessenteConfig,
    );
  }

  protected constructor(
    name: string,
    settings: SmsSettings<SmsMessenteOptions, SmsMessenteOptions>,
    hooks: HookSet<SmsHook> | undefined,
  ) {
    super('messente', name, settings, undefined, hooks);
  }

  /**
   * A delivery report (a JSON body posted to `dlr_url`): `X-Messente-Signature` is the
   * HMAC-SHA256 of the raw body, keyed with the password of the API key that sent the message;
   * compared in constant time, as hex (or base64; the docs name no encoding). A report of another
   * channel is left out. The `timestamp` carries no offset, so it is left out.
   * @see https://messente.com/documentation/api-setup/security/
   * @see https://messente.com/documentation/omnichannel-api/delivery-report/
   */
  protected override reportsOf(wire: WireReport): readonly SmsReport[] {
    this._checkSignature(wire);
    const report = this.reportJsonOf(wire);
    const messageId = this._textOf(report['message_id']);
    const channel = this._textOf(report['channel']);
    if (messageId === undefined || (channel !== undefined && channel !== 'sms')) {
      return [];
    }
    const providerStatus = this._textOf(report['status']) ?? '';
    const status = MESSENTE_STATUSES[providerStatus] ?? 'unknown';
    const to = this._textOf(report['to']);
    const reason = this._reasonOf(report);
    return [
      {
        messageId,
        ...(to === undefined ? {} : { to: to.startsWith('+') ? to : `+${to}` }),
        status,
        providerStatus,
        ...(status === 'delivered' || status === 'sent' || reason === undefined ? {} : { reason }),
      },
    ];
  }

  /**
   * The address the driver calls, for the transport policy of `@leyyo/core` (common-1660): an
   * address given in the options; the default one is the provider's `https` address.
   */
  protected override transportOf(options: SmsMessenteOptions): readonly SmsTransport[] {
    return options.baseUrl === undefined ? [] : [{ address: options.baseUrl }];
  }

  /**
   * Creates the client; makes no call.
   * @throws {DeveloperError} `leyyo.sms.messente.missing-credentials`,
   * `leyyo.sms.messente.wrong-option`.
   */
  protected open(): Promise<HttpClient> {
    const { username, password, textStore, priority, baseUrl, callTimeoutMs } = this.resolved();
    if (username.trim() === '' || password === '') {
      throw new DeveloperError(
        'leyyo.sms.messente.missing-credentials',
        'A Messente connection needs the username and password of an API key',
        {
          connection: this.name,
          driver: this.tech,
          hint: 'Messente takes Basic authentication of the username and password of an HTTP API key.',
          fix: 'Give SMS_MESSENTE_USERNAME and SMS_MESSENTE_PASSWORD of an API key of the Messente dashboard.',
        },
      );
    }
    this._checkOption('textStore', textStore, TEXT_STORES);
    this._checkOption('priority', priority, PRIORITIES);
    const timeoutMs = callTimeoutMs ?? SMS_CALL_TIMEOUT_MS;
    return Promise.resolve(
      new HttpClient({
        ...this.insecureOption(),
        name: 'messente',
        baseUrl: baseUrl ?? SMS_MESSENTE_BASE_URL,
        // A third party: no correlation id, no baggage; only its own credentials.
        shouldSendCorrelationId: false,
        shouldPropagate: false,
        basicAuth: { user: username, password },
        // 0 leaves the time to the client's provider.
        ...(timeoutMs === 0 ? {} : { timeoutMs }),
      }),
    );
  }

  protected disconnect(): Promise<void> {
    // The client holds no connection of its own.
    return Promise.resolve();
  }

  protected deliver(native: HttpClient, wire: WireSms, signal: AbortSignal): Promise<SmsDelivery> {
    this._check(wire);
    return this.deliverEach(wire, signal, async (to, each) => {
      const { body } = await native.post<MessenteAnswer | undefined>(PATH, this._bodyOf(wire, to), {
        signal: each,
        retry: false,
      });
      return this._resultOf(to, body);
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
    const byCode = this._classOfError(this._errorOf(e.sensitive['body']));
    if (byCode !== undefined) {
      return byCode;
    }
    const status = e.params['status'];
    return typeof status === 'number' ? this.classOfStatus(status) : undefined;
  }

  /** Messente's code of an error answer (`103`, `105`), the `reason` of the mapped class. */
  protected override errorReasonOf(e: unknown): string | undefined {
    return e instanceof BaseError
      ? this._textOf(this._errorOf(e.sensitive['body'])?.code)
      : undefined;
  }

  /**
   * The class of the first error of an answer: by its code, `105` (invalid data) refined by its
   * `source` (the recipient, the sender) and `detail` (the balance).
   */
  private _classOfError(item: MessenteErrorItem | undefined): SmsErrorClass | undefined {
    const code = this._textOf(item?.code);
    if (code === undefined) {
      return undefined;
    }
    if (code === '105' || code === '106') {
      const source = this._textOf(item?.source) ?? '';
      const detail = this._textOf(item?.detail) ?? '';
      if (/credit|balance|funds/i.test(detail)) {
        return SmsQuotaError;
      }
      if (/(^|\[)to(\]|$)/.test(source)) {
        return SmsInvalidNumberError;
      }
      if (/sender/i.test(source)) {
        // A sender the account may not use.
        return SmsAuthenticationError;
      }
    }
    return CODES[code];
  }

  /** The first entry of `errors` of an error answer. */
  private _errorOf(body: unknown): MessenteErrorItem | undefined {
    if (typeof body !== 'object' || body === null || !('errors' in body)) {
      return undefined;
    }
    const { errors } = body;
    const [first]: unknown[] = Array.isArray(errors) ? (errors as unknown[]) : [];
    return typeof first === 'object' && first !== null ? first : undefined;
  }

  /**
   * An option that takes a value from a list.
   * @throws {DeveloperError} `leyyo.sms.messente.wrong-option`.
   */
  private _checkOption(option: string, value: string | undefined, values: readonly string[]): void {
    if (value === undefined || values.includes(value)) {
      return;
    }
    throw new DeveloperError(
      'leyyo.sms.messente.wrong-option',
      'An option of a Messente connection has a value Messente does not take',
      {
        connection: this.name,
        driver: this.tech,
        option,
        values: values.join(', '),
        hint: 'Messente takes only the listed values of this option.',
        fix: 'Give one of the listed values, or leave the option out for Messente’s default.',
      },
    );
  }

  /**
   * What the SMS channel cannot take, refused before the call.
   * @throws {SmsInvalidError} with the `field`.
   */
  private _check(wire: WireSms): void {
    if (wire.template !== undefined) {
      // The SMS channel sends a text; Messente's templates belong to other channels (WhatsApp).
      throw new SmsInvalidError({
        connection: this.name,
        driver: this.tech,
        op: 'send',
        field: 'template',
      });
    }
  }

  /**
   * The omnimessage of one recipient: `to`, one SMS in `messages` (`channel`, `text`, `sender`,
   * `validity`) and the optional fields.
   */
  private _bodyOf(wire: WireSms, to: string): Record<string, unknown> {
    const { dlrUrl, textStore, priority } = this.resolved();
    const { validityMs, sendAt, from } = wire;
    const sms: Record<string, unknown> = {
      channel: 'sms',
      text: wire.text ?? '',
      ...(from === undefined ? {} : { sender: from.value }),
      // Minutes, rounded up, at least one.
      ...(validityMs === undefined
        ? {}
        : { validity: Math.max(Math.ceil(validityMs / MINUTE_MS), 1) }),
    };
    const fields: Record<string, unknown> = {
      to,
      messages: [sms],
      dlr_url: dlrUrl,
      text_store: textStore,
      priority,
      time_to_send: sendAt?.toISOString(),
    };
    return Object.fromEntries(Object.entries(fields).filter(([, v]) => v !== undefined));
  }

  /**
   * The result of one recipient: the `message_id` of its SMS, the id of its delivery reports.
   * @throws {SmsProviderError} for an answer without one.
   */
  private _resultOf(to: string, body: MessenteAnswer | undefined): SmsRecipientResult {
    const messages = Array.isArray(body?.messages) ? (body.messages as unknown[]) : [];
    const sms = messages.find(
      (m): m is MessenteMessage =>
        typeof m === 'object' && m !== null && (m as MessenteMessage).channel === 'sms',
    );
    const id = this._textOf(sms?.message_id);
    if (id === undefined) {
      throw new SmsProviderError({
        connection: this.name,
        driver: this.tech,
        op: 'send',
        $sensitive: { body },
      });
    }
    return { to, isAccepted: true, messageId: id };
  }

  /**
   * Checks `X-Messente-Signature`: the HMAC-SHA256 of the raw body keyed with the password, as hex
   * (any case) or base64.
   * @throws {SmsReportSignatureError} for another or none.
   */
  private _checkSignature(wire: WireReport): void {
    const { password } = this.resolved();
    const given = wire.headers['x-messente-signature'];
    if (given === undefined || given === '') {
      throw this.refuseReport('no X-Messente-Signature');
    }
    const hex = webhookHmac.hmac('sha256', password, wire.bytes, 'hex');
    const base64 = webhookHmac.hmac('sha256', password, wire.bytes, 'base64');
    if (!webhookHmac.isEqual(hex, given.toLowerCase()) && !webhookHmac.isEqual(base64, given)) {
      throw this.refuseReport('X-Messente-Signature does not match');
    }
  }

  /** The reason of a report: `err` without leading zeros (none for `0`), else `error`. */
  private _reasonOf(report: Readonly<Record<string, unknown>>): string | undefined {
    const err = this._textOf(report['err']);
    return err === undefined || /^0+$/.test(err)
      ? this._textOf(report['error'])
      : err.replace(/^0+(?=\d)/, '');
  }

  /** A code or a text as a string; `undefined` for none or an empty one. */
  private _textOf(value: unknown): string | undefined {
    if (typeof value === 'number' && Number.isFinite(value)) {
      return String(value);
    }
    return typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined;
  }
}
