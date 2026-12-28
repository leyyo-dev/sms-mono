import { BaseError, DeveloperError, logger, type HookSet } from '@leyyo/core';
import {
  SMS_CALL_TIMEOUT_MS,
  SmsAuthenticationError,
  SmsBase,
  SmsInvalidError,
  SmsInvalidNumberError,
  SmsProviderError,
  SmsRejectedError,
  SmsSetup,
  SmsTimeoutError,
  SmsUnavailableError,
  smsSegmentTool,
  smsShiftTables,
  type SmsDelivery,
  type SmsErrorClass,
  type SmsHook,
  type SmsRecipientResult,
  type SmsReport,
  type SmsSettings,
  type WireReport,
  type WireSms,
  type SmsTransport,
} from '@leyyo/sms';
import { turkishShiftTable } from '@leyyo/sms/shift/turkish';
import {
  HttpClient,
  HttpClientCanceledError,
  HttpClientNetworkError,
  HttpClientTimeoutError,
} from '@leyyo/http';
import {
  SMS_NETGSM_BASE_URL,
  SmsNetgsmConfig,
  type SmsNetgsmEncoding,
  type SmsNetgsmOptions,
} from './config/netgsm.config.ts';
import {
  CODES,
  DELIVERED_DATE,
  E164,
  END_MARGIN_MS,
  ISTANBUL,
  LETTER,
  MAX_REFERENCE,
  MAX_SCHEDULE_MONTHS,
  MAX_SENDER_ID,
  MAX_TEMPLATE_RECIPIENTS,
  MAX_VALIDITY_MS,
  MIN_SENDER_ID,
  NATIONAL,
  NETGSM_STATUSES,
  NOT_DELIVERED,
  NUMBER_LIKE,
  NUMBER_REASONS,
  RENEW_AGAIN_MS,
  RENEW_BEFORE_MS,
  SCOPE,
  SUSPENDED,
  TEMPLATE_ID,
  TURKISH,
} from './constants.ts';
import { FQN } from './leyyo/namespace.ts';

const log = logger.named(FQN.of('SmsNetgsm'));

/** The setup of `SmsNetgsm`: `.configure(...)`, `.attach()`. */
export class SmsNetgsmSetup extends SmsSetup<SmsNetgsm, SmsNetgsmOptions> {}

/** The most recipients of one message: Netgsm lists at most 100 refused records in its answer. */
export const SMS_NETGSM_MAX_RECIPIENTS = 100;

/** The answer of `POST /auth/v3/token`. */
interface NetgsmToken {
  readonly access_token?: unknown;
  readonly expires_in?: unknown;
}

/** A record Netgsm refused, in the answer of `POST /sms/v3/send` and of its 422. */
interface NetgsmRejected {
  readonly index?: unknown;
  readonly reason?: unknown;
}

/** The answer of `POST /sms/v3/send`, and the body of its errors (`code`, `message`). */
interface NetgsmAnswer {
  readonly jobId?: unknown;
  readonly code?: unknown;
  readonly message?: unknown;
  readonly rejectedItems?: unknown;
}

/** A token of the authorization API, when it is to be renewed and when it ends, epoch milliseconds. */
interface CachedToken {
  readonly value: string;
  readonly renewAt: number;
  readonly endsAt: number;
}

/**
 * Netgsm over its SMS API v3 (`POST /sms/v3/send`), through `HttpClient` of `@leyyo/http`: a
 * Bearer token of its authorization API (`POST /auth/v3/token` with the user name and password),
 * renewed 5 minutes before it ends. `SmsNetgsm.configure(SMS_NETGSM_CONFIG)` reads `SMS_NETGSM_*`,
 * `.configure({ username, password })` takes the options. The application attaches an http-client
 * provider (`@leyyo/http-fetch`).
 *
 * A message goes as one job (`jobId`) of one record per recipient; Netgsm answers the records it
 * refused (`rejectedItems`), which are refused results. A template goes to
 * `POST /sms/v3/send/template` (sms-13); tags are dropped.
 * Opening makes no call: the first send logs in.
 */
export class SmsNetgsm extends SmsBase<HttpClient, SmsNetgsmOptions> {
  /** The provider sends Turkish letters with the Turkish single shift table (sms-11). */
  override readonly shiftTable = 'turkish' as const;
  /** The setup of a Netgsm connection; `main` without a name. */
  static create(name?: string): SmsNetgsmSetup {
    return new SmsNetgsmSetup(
      name,
      (settings, n, _library, hooks) => new SmsNetgsm(n, settings, hooks),
      SmsNetgsmConfig,
    );
  }

  /** The token of the authorization API, while it is valid. */
  private _token: CachedToken | undefined;

  protected constructor(
    name: string,
    settings: SmsSettings<SmsNetgsmOptions, SmsNetgsmOptions>,
    hooks: HookSet<SmsHook> | undefined,
  ) {
    super('netgsm', name, settings, undefined, hooks);
    // The table the parts are counted with (`shiftTable`); attaching it again does nothing.
    smsShiftTables.attach(turkishShiftTable);
  }

  /**
   * A push of delivery reports (`{ numbers: [...] }`, one entry per recipient), checked by the
   * secret of its address (`reportSecret`, the query parameter `secret`), since Netgsm signs no
   * push. The `messageId` is `jobid` (the `jobId` of a send); a `status` of `2` gives its
   * `errorCode` as the reason, another failure its `status`.
   * @see https://api-docs.netgsm.com.tr/sms/webhooks/register-report-webhook/
   */
  protected override reportsOf(wire: WireReport): readonly SmsReport[] {
    this.checkReportSecret(wire, this.resolved().reportSecret);
    const items = this.reportJsonOf(wire)['numbers'];
    if (!Array.isArray(items)) {
      throw this.refuseReport('a body without a list of reports');
    }
    return items.flatMap((r: unknown): SmsReport[] => {
      const item = (typeof r === 'object' && r !== null ? r : {}) as Record<string, unknown>;
      const messageId = item['jobid'];
      const code = item['status'];
      if (typeof messageId !== 'string' || messageId === '' || typeof code !== 'number') {
        return [];
      }
      const status = NETGSM_STATUSES[code] ?? 'unknown';
      const providerStatus = String(code);
      const error = item['errorCode'];
      const reason =
        code === NOT_DELIVERED && typeof error === 'number' && error !== 0
          ? String(error)
          : providerStatus;
      const to = this._reportNumberOf(item['number']);
      const at = this._reportTimeOf(item['deliveredDate']);
      return [
        {
          messageId,
          ...(to === undefined ? {} : { to }),
          status,
          providerStatus,
          ...(status === 'delivered' ? {} : { reason }),
          ...(at === undefined ? {} : { at }),
        },
      ];
    });
  }

  /**
   * The recipient of a report in E.164: ten digits are a Turkish number (the form of Netgsm's
   * example), a number with `+` stays; another form is left out, since Netgsm documents none.
   */
  private _reportNumberOf(number: unknown): string | undefined {
    const text = typeof number === 'string' ? number : '';
    if (NATIONAL.test(text)) {
      return `+90${text}`;
    }
    return E164.test(text) ? text : undefined;
  }

  /** `deliveredDate` (the clock of Turkey, UTC+3) in ISO 8601; `undefined` for none. */
  private _reportTimeOf(date: unknown): string | undefined {
    const parts = typeof date === 'string' ? DELIVERED_DATE.exec(date) : null;
    const when = new Date(`${parts?.[1] ?? ''}T${parts?.[2] ?? ''}+03:00`);
    return Number.isNaN(when.getTime()) ? undefined : when.toISOString();
  }

  /**
   * The address the driver calls, for the transport policy of `@leyyo/core` (common-1660): an
   * address given in the options; the default one is the provider's `https` address.
   */
  protected override transportOf(options: SmsNetgsmOptions): readonly SmsTransport[] {
    return options.baseUrl === undefined ? [] : [{ address: options.baseUrl }];
  }

  /**
   * Creates the client; makes no call.
   * @throws {DeveloperError} `leyyo.sms.netgsm.wrong-sender-id`, `leyyo.sms.netgsm.missing-credentials`.
   */
  protected open(): Promise<HttpClient> {
    this._checkFrom();
    const { username, password, baseUrl, callTimeoutMs } = this.resolved();
    if (username.trim() === '' || password === '') {
      throw new DeveloperError(
        'leyyo.sms.netgsm.missing-credentials',
        'A Netgsm connection needs a user name and its password',
        {
          connection: this.name,
          driver: this.tech,
          hint: 'Netgsm gives a token for the user name (the subscriber number or an API sub-user) and its password.',
          fix: 'Give SMS_NETGSM_USERNAME and SMS_NETGSM_PASSWORD.',
        },
      );
    }
    this._token = undefined;
    const timeoutMs = callTimeoutMs ?? SMS_CALL_TIMEOUT_MS;
    return Promise.resolve(
      new HttpClient({
        ...this.insecureOption(),
        name: 'netgsm',
        baseUrl: baseUrl ?? SMS_NETGSM_BASE_URL,
        // A third party: no correlation id, no baggage; only its own token.
        shouldSendCorrelationId: false,
        shouldPropagate: false,
        // The token of the last login; the login itself sends none.
        tokenProvider: () => Promise.resolve(this._token?.value),
        ...(timeoutMs === 0 ? {} : { timeoutMs }),
      }),
    );
  }

  /**
   * Checks the `from` of the options, when it is a sender id, against BTK's rule (sms-22).
   * @throws {DeveloperError} `leyyo.sms.netgsm.wrong-sender-id`.
   */
  private _checkFrom(): void {
    const from = this.resolved().from?.trim();
    if (from === undefined || !LETTER.test(from) || !this._isSenderIdRefused(from)) {
      return;
    }
    throw new DeveloperError(
      'leyyo.sms.netgsm.wrong-sender-id',
      'The from of a Netgsm connection breaks the rule of BTK for sender ids',
      {
        connection: this.name,
        driver: this.tech,
        hint: "Since 2026-04-01 the sender id of an application's message in Turkey has 3 to 11 characters, no two spaces in a row, and no letters standing in for the digits of a number (O for 0, I for 1): article 7(3) of BTK's CLI rules, board decision 2025/DK-YED/398.",
        fix: 'Give SMS_NETGSM_FROM a sender id of 3 to 11 characters registered to the account.',
      },
    );
  }

  /**
   * Whether an alphanumeric sender id breaks BTK's rule for the messages of applications
   * (article 7(3) of the CLI rules, board decision 2025/DK-YED/398, in force since 2026-04-01): 3
   * to 11 characters, no space at either end, no two spaces in a row, no letters standing in for
   * the digits of a number (`O` for `0`, `I` for `1`). The decision judges the intent of such
   * letters; only an id made of digits, `O` and `I` alone is refused here.
   * @see https://www.btk.gov.tr/kurul-kararlari (2025/DK-YED/398)
   */
  private _isSenderIdRefused(id: string): boolean {
    return (
      id.length < MIN_SENDER_ID ||
      id.length > MAX_SENDER_ID ||
      id !== id.trim() ||
      id.includes('  ') ||
      NUMBER_LIKE.test(id)
    );
  }

  protected disconnect(): Promise<void> {
    // The client holds no connection of its own; the token is forgotten.
    this._token = undefined;
    return Promise.resolve();
  }

  protected async deliver(
    native: HttpClient,
    wire: WireSms,
    signal: AbortSignal,
  ): Promise<SmsDelivery> {
    const sender = this._check(wire);
    await this._tokenOf(native, signal);
    try {
      const { body } = await native.post<NetgsmAnswer | undefined>(
        wire.template === undefined ? 'sms/v3/send' : 'sms/v3/send/template',
        this._bodyOf(wire, sender),
        { signal, retry: false },
      );
      return this._deliveryOf(wire, body);
    } catch (e) {
      if (e instanceof BaseError && e.params['status'] === 401) {
        // The token ended early or was revoked: the next send logs in again.
        this._token = undefined;
      }
      throw e;
    }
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
    const byCode = this._classOfAnswer(answer);
    if (byCode !== undefined) {
      return byCode;
    }
    const status = e.params['status'];
    return typeof status === 'number' ? this.classOfStatus(status) : undefined;
  }

  /** The class of an error answer of Netgsm by its `code`; `undefined` for an unknown one. */
  private _classOfAnswer(answer: unknown): SmsErrorClass | undefined {
    if (typeof answer !== 'object' || answer === null) {
      return undefined;
    }
    const { code, message, rejectedItems } = answer as NetgsmAnswer;
    if (code === 'NO_DELIVERABLE_MESSAGES') {
      // Every record refused: about the numbers only, or about the message.
      const reasons = Array.isArray(rejectedItems)
        ? rejectedItems.map((r: NetgsmRejected) => r.reason)
        : [];
      const isNumbers =
        reasons.length > 0 && reasons.every((r) => typeof r === 'string' && NUMBER_REASONS.has(r));
      return isNumbers ? SmsInvalidNumberError : SmsRejectedError;
    }
    if (code === 'RATE_LIMITED' && message === SUSPENDED) {
      return SmsAuthenticationError;
    }
    return typeof code === 'string' ? CODES[code] : undefined;
  }

  /**
   * The token of the authorization API: the cached one while it is valid, else a new one; one
   * login for concurrent sends.
   */
  private async _tokenOf(native: HttpClient, signal: AbortSignal): Promise<string> {
    const cached = this._token;
    if (cached !== undefined && Date.now() < cached.renewAt) {
      return cached.value;
    }
    if (cached !== undefined && Date.now() < cached.endsAt) {
      this._renew(native, cached);
      return cached.value;
    }
    return this.sharedLogin(native, signal, () => this._loginOf(native, signal));
  }

  /**
   * Renews a token that is still valid beside the sends, which go on with it: a login that is down
   * or slow fails none of them. The next try is `RENEW_AGAIN_MS` later.
   */
  private _renew(native: HttpClient, cached: CachedToken): void {
    this._token = { ...cached, renewAt: Date.now() + RENEW_AGAIN_MS };
    const limitMs = this.resolved().callTimeoutMs ?? SMS_CALL_TIMEOUT_MS;
    // `0` leaves the time to the client's provider for a send; beside the sends it has an end.
    const signal = AbortSignal.timeout(limitMs === 0 ? SMS_CALL_TIMEOUT_MS : limitMs);
    this._loginOf(native, signal).catch((e: unknown) => {
      log.warn('the token of Netgsm was not renewed; the current one is used until it ends', e, {
        connection: this.name,
        endsAt: new Date(cached.endsAt).toISOString(),
      });
    });
  }

  /**
   * Logs in with the user name and password and keeps the token.
   * @throws {SmsProviderError} for an answer without a token.
   */
  private async _loginOf(native: HttpClient, signal: AbortSignal): Promise<string> {
    const { username, password } = this.resolved();
    const { body } = await native.post<NetgsmToken | undefined>(
      'auth/v3/token',
      { username, password, scope: SCOPE },
      { signal, retry: false, shouldSendToken: false },
    );
    const value = body?.access_token;
    if (typeof value !== 'string' || value === '') {
      throw new SmsProviderError({ connection: this.name, driver: this.tech, op: 'send' });
    }
    const seconds = Number(body?.expires_in);
    const lifeMs = Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : 0;
    const now = Date.now();
    this._token = {
      value,
      renewAt: now + Math.max(lifeMs - RENEW_BEFORE_MS, 0),
      endsAt: now + Math.max(lifeMs - END_MARGIN_MS, 0),
    };
    return value;
  }

  /**
   * What the API cannot take, refused before the call; answers the `sender`.
   * @throws {SmsInvalidError} with the `field`.
   */
  private _check(wire: WireSms): string {
    const refuse = (field: string): never => {
      throw new SmsInvalidError({ connection: this.name, driver: this.tech, op: 'send', field });
    };
    if (wire.from?.kind === 'alphanumeric' && this._isSenderIdRefused(wire.from.value)) {
      // BTK's rule for sender ids (sms-22).
      refuse('from');
    }
    if (wire.template !== undefined && !TEMPLATE_ID.test(wire.template.id)) {
      refuse('template');
    }
    const most = wire.template === undefined ? SMS_NETGSM_MAX_RECIPIENTS : MAX_TEMPLATE_RECIPIENTS;
    if (wire.to.length > most) {
      refuse('to');
    }
    if (wire.validityMs !== undefined && wire.validityMs > MAX_VALIDITY_MS) {
      refuse('validity');
    }
    if (wire.sendAt !== undefined) {
      const latest = new Date();
      latest.setMonth(latest.getMonth() + MAX_SCHEDULE_MONTHS);
      if (wire.sendAt.getTime() > latest.getTime()) {
        refuse('send-at');
      }
    }
    return this._senderOf(wire) ?? refuse('from');
  }

  /**
   * The `sender`: an alphanumeric header as it is, or the subscriber number without `+90`;
   * `undefined` when there is none or it is of another kind.
   */
  private _senderOf(wire: WireSms): string | undefined {
    const { from } = wire;
    if (from?.kind === 'alphanumeric') {
      return from.value;
    }
    return from?.kind === 'phone' ? TURKISH.exec(from.value)?.[1] : undefined;
  }

  /**
   * The body of `POST /sms/v3/send`, or of `POST /sms/v3/send/template` for a template: one entry
   * per recipient with the template's id as a number and its values as `params`; the text is
   * Netgsm's, so the encoding is sent only when the options force one.
   */
  private _bodyOf(wire: WireSms, sender: string): Record<string, unknown> {
    const { iysFilter, partnerCode, appName, encoding } = this.resolved();
    const text = wire.text ?? '';
    const { reference, sendAt, validityMs, template } = wire;
    const start = sendAt ?? new Date();
    return {
      sender,
      ...(template === undefined
        ? {
            messages: wire.to.map((recipient) => ({ text, recipient })),
            encoding: this._encodingOf(text),
          }
        : {
            templates: wire.to.map((recipient) => ({
              templateId: Number(template.id),
              recipient,
              ...(template.data === undefined ? {} : { params: template.data }),
            })),
            ...(encoding === undefined ? {} : { encoding }),
          }),
      ...(iysFilter === undefined ? {} : { iysFilter }),
      ...(sendAt === undefined ? {} : { startAt: this._istanbul(sendAt) }),
      ...(validityMs === undefined
        ? {}
        : { stopAt: this._istanbul(new Date(start.getTime() + validityMs)) }),
      ...(partnerCode === undefined ? {} : { partnerCode }),
      ...(reference === undefined || reference.length > MAX_REFERENCE
        ? {}
        : { referenceId: reference }),
      ...(appName === undefined ? {} : { appName }),
    };
  }

  /**
   * The character set of a text: the options', else `DEFAULT` for GSM-7, `TURKISH` when only the
   * Turkish letters are outside GSM-7, `UNICODE` otherwise.
   */
  private _encodingOf(text: string): SmsNetgsmEncoding {
    const forced = this.resolved().encoding;
    if (forced !== undefined) {
      return forced;
    }
    if (smsSegmentTool.of(text).encoding === 'gsm-7') {
      return 'DEFAULT';
    }
    return smsSegmentTool.of(text, { shift: 'turkish' }).encoding === 'gsm-7'
      ? 'TURKISH'
      : 'UNICODE';
  }

  /** A time as Netgsm takes it: the wall clock of Istanbul with its offset (`+03:00`). */
  private _istanbul(date: Date): string {
    const parts: Record<string, string> = {};
    for (const part of ISTANBUL.formatToParts(date)) {
      parts[part.type] = part.value;
    }
    const zone = parts['timeZoneName'] ?? 'GMT';
    const offset = zone === 'GMT' ? '+00:00' : zone.slice(3);
    const day = `${parts['year'] ?? ''}-${parts['month'] ?? ''}-${parts['day'] ?? ''}`;
    const time = `${parts['hour'] ?? ''}:${parts['minute'] ?? ''}:${parts['second'] ?? ''}`;
    return `${day}T${time}${offset}`;
  }

  /**
   * The results from the answer: the records of `rejectedItems` (by `index`) are refused with their
   * `reason`, the others accepted; the `jobId` is the id of the sending.
   * @throws {SmsProviderError} for an answer without a `jobId`.
   */
  private _deliveryOf(wire: WireSms, body: NetgsmAnswer | undefined): SmsDelivery {
    const jobId = body?.jobId;
    if (typeof jobId !== 'string' || jobId === '') {
      throw new SmsProviderError({ connection: this.name, driver: this.tech, op: 'send' });
    }
    const reasons = new Map<number, string>();
    const rejected: unknown = body?.rejectedItems;
    for (const item of Array.isArray(rejected) ? (rejected as NetgsmRejected[]) : []) {
      if (typeof item.index === 'number') {
        reasons.set(item.index, typeof item.reason === 'string' ? item.reason : 'REJECTED');
      }
    }
    const results = wire.to.map((to, index): SmsRecipientResult => {
      const reason = reasons.get(index);
      return reason === undefined ? { to, isAccepted: true } : { to, isAccepted: false, reason };
    });
    return { batchId: jobId, results };
  }
}
