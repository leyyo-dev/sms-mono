import { BaseError, type HookSet } from '@leyyo/core';
import {
  SMS_CALL_TIMEOUT_MS,
  SmsAuthenticationError,
  SmsBase,
  SmsInvalidError,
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
  type SmsTemplate,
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
import { huaweiWsseSigner } from '@leyyo/http-signers';
import {
  SMS_HUAWEI_MAX_RECIPIENTS,
  SmsHuaweiConfig,
  type SmsHuaweiOptions,
} from './config/huawei.config.ts';

/** The statuses of Huawei's status reports; any other code is a failure. */
const HUAWEI_STATUSES: Readonly<Record<string, SmsReportStatus>> = {
  DELIVRD: 'delivered',
  ACCEPTD: 'sent',
  EXPIRED: 'expired',
  UNKNOWN: 'unknown',
  REJECTD: 'rejected',
  MILIMIT: 'rejected',
  LIMIT: 'rejected',
  KEYWORD: 'rejected',
  BLACK: 'rejected',
};

/** The setup of `SmsHuawei`: `.configure(...)`, `.attach()`. */
export class SmsHuaweiSetup extends SmsSetup<SmsHuawei, SmsHuaweiOptions> {}

/** The status of one number in the answer of `batchSendSms`. */
interface HuaweiItem {
  readonly originTo?: unknown;
  readonly smsMsgId?: unknown;
  readonly status?: unknown;
}

/** The answer of `batchSendSms`, also of an error status: its code and the statuses. */
interface HuaweiAnswer {
  readonly code?: unknown;
  readonly result?: unknown;
}

/** The path of `batchSendSms`. */
const PATH = '/sms/batchSendSms/v1';

/** The code of a call, and the status of a number, that Huawei took. */
const OK = '000000';

/** The code of a call that failed for its numbers: their statuses say why. */
const SEND_FAILED = 'E000510';

/** The longest `extend` (the reference). */
const MAX_EXTEND = 128;

/** What `extend` cannot hold: spaces and braces. */
const EXTEND_REFUSED = /[\s{}]/;

/** A variable of a Huawei template: `${1}`, `${2}`, ... */
const VARIABLE = /^[1-9]\d*$/;

/**
 * Huawei's codes that say more than the status. The authentication ones: the `Authorization` and
 * `X-WSSE` headers (E000001 to E000008, E000020 to E000026), the App Key and the digest (E000101
 * to E000112, E000110 a `Created` more than its window away), the IP address (E000620).
 */
const CODES: readonly (readonly [RegExp, SmsErrorClass])[] = [
  [/^E00000[1-8]$/, SmsAuthenticationError],
  [/^E00002[0-6]$/, SmsAuthenticationError],
  [/^E0001(0[1-9]|1[0-2])$/, SmsAuthenticationError],
  [/^E000620$/, SmsAuthenticationError],
  // The daily or monthly limit, the limit of a country.
  [/^E000623$|^E000630$/, SmsQuotaError],
  // A number: too many messages waiting, its frequency limit.
  [/^E200015$|^E200048$/, SmsQuotaError],
  // A number: the template, its variables, a duplicate number.
  [/^E2000(2[89]|3[0-3]|41)$/, SmsRejectedError],
];

/**
 * Huawei Cloud Message & SMS (MSGSMS) over `batchSendSms` (`POST /sms/batchSendSms/v1`), through
 * `HttpClient` of `@leyyo/http`, without an SDK (Huawei has none for it): the App Key and App
 * Secret of the SMS application go as X-WSSE (`huaweiWsseSigner` of `@leyyo/http-signers`), the
 * parameters as a form body. The application attaches an http-client provider
 * (`@leyyo/http-fetch`). `SmsHuawei.configure(SMS_HUAWEI_CONFIG)` reads `SMS_HUAWEI_*`,
 * `.configure({ appKey, appSecret, baseUrl, channel })` takes the options.
 *
 * MSGSMS sends approved templates only: one call per message to all its recipients (at most 500),
 * from the channel number of the signature (`channel`; a message's `from` is refused), with the variables `${1}`, `${2}`, ... from
 * `data` keys `"1"`, `"2"`, .... Huawei answers a status per number; a number it refused is a
 * refused result. Opening makes no call.
 */
export class SmsHuawei extends SmsBase<HttpClient, SmsHuaweiOptions> {
  /** The setup of a Huawei Cloud MSGSMS connection; `main` without a name. */
  static create(name?: string): SmsHuaweiSetup {
    return new SmsHuaweiSetup(
      name,
      (settings, n, _library, hooks) => new SmsHuawei(n, settings, hooks),
      SmsHuaweiConfig,
    );
  }

  protected constructor(
    name: string,
    settings: SmsSettings<SmsHuaweiOptions, SmsHuaweiOptions>,
    hooks: HookSet<SmsHook> | undefined,
  ) {
    super('huawei', name, settings, undefined, hooks);
  }
  /**
   * A status report (a form body), checked by the secret of its address (`reportSecret`, the query
   * parameter `secret`): Huawei pushes reports unauthenticated unless AK/SK pushing is set up.
   * `status` `DELIVRD` is `delivered`, `ACCEPTD` `sent`, `EXPIRED` `expired`, `REJECTD` and the
   * platform's limits and blocks `rejected`, `UNKNOWN` `unknown`, any other code `failed` with the
   * code (or `orgCode`) as the reason; `updateTime` (UTC) is the time.
   * @see https://support.huaweicloud.com/intl/en-us/api-msgsms/sms_05_0003.html
   */
  protected override reportsOf(wire: WireReport): readonly SmsReport[] {
    this.checkReportSecret(wire, this.resolved().reportSecret);
    const fields = this.reportFormOf(wire);
    const messageId = fields['smsMsgId'];
    const providerStatus = fields['status'] ?? '';
    if (messageId === undefined || messageId === '') {
      return [];
    }
    const status = HUAWEI_STATUSES[providerStatus] ?? 'failed';
    const to = fields['to'];
    const at = fields['updateTime'] === undefined ? undefined : new Date(fields['updateTime']);
    const reason = fields['orgCode'] ?? providerStatus;
    return [
      {
        messageId,
        ...(to === undefined || to === '' ? {} : { to: to.startsWith('+') ? to : `+${to}` }),
        status,
        providerStatus,
        ...(status === 'delivered' || status === 'sent' ? {} : { reason }),
        ...(at === undefined || Number.isNaN(at.getTime()) ? {} : { at: at.toISOString() }),
      },
    ];
  }

  /**
   * The address the driver calls, for the transport policy of `@leyyo/core` (common-1660): an
   * address given in the options; the default one is the provider's `https` address.
   */
  protected override transportOf(options: SmsHuaweiOptions): readonly SmsTransport[] {
    return [{ address: options.baseUrl }];
  }

  /** Creates the client; makes no call (MSGSMS has no call every application may make). */
  protected open(): Promise<HttpClient> {
    const { appKey, appSecret, baseUrl, callTimeoutMs } = this.resolved();
    const timeoutMs = callTimeoutMs ?? SMS_CALL_TIMEOUT_MS;
    return Promise.resolve(
      new HttpClient({
        ...this.insecureOption(),
        name: 'huawei',
        baseUrl: baseUrl.replace(/\/+$/, ''),
        // A third party: no correlation id, no baggage.
        shouldSendCorrelationId: false,
        shouldPropagate: false,
        signer: huaweiWsseSigner({ appKey, appSecret }),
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
    const { body } = await native.post<HuaweiAnswer | undefined>(PATH, this._formOf(wire), {
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      signal,
      retry: false,
    });
    const answer = body ?? {};
    const code = answer.code;
    if (typeof code === 'string' && code !== OK && !Array.isArray(answer.result)) {
      // 200 with the code of the whole call and no statuses.
      const cls = this._classOfCode(code) ?? SmsProviderError;
      throw new cls({ connection: this.name, driver: this.tech, op: 'send', reason: code });
    }
    return { results: this._resultsOf(wire, answer) };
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
    // An error status: Huawei's code (for E000510 the status of the first number), then the status.
    const body = e.sensitive['body'];
    const answer: HuaweiAnswer = typeof body === 'object' && body !== null ? body : {};
    const code = answer.code === SEND_FAILED ? this._firstStatusOf(answer) : answer.code;
    const byCode = typeof code === 'string' ? this._classOfCode(code) : undefined;
    if (byCode !== undefined) {
      return byCode;
    }
    const status = e.params['status'];
    return typeof status === 'number' ? this.classOfStatus(status) : undefined;
  }

  /** The class of a code or a status of Huawei; `undefined` for one the table does not know. */
  private _classOfCode(code: string): SmsErrorClass | undefined {
    return CODES.find(([pattern]) => pattern.test(code))?.[1];
  }

  /** @throws {SmsInvalidError} with the `field`. */
  private _refuse(field: string): never {
    throw new SmsInvalidError({ connection: this.name, driver: this.tech, op: 'send', field });
  }

  /**
   * The form body of `batchSendSms` of a message.
   * @throws {SmsInvalidError} for what `batchSendSms` cannot take.
   */
  private _formOf(wire: WireSms): string {
    const { channel, signature, statusCallback } = this.resolved();
    const { template, reference } = wire;
    if (template === undefined) {
      // MSGSMS sends approved templates only.
      this._refuse('text');
    }
    if (wire.from !== undefined) {
      // The channel number of the connection is the sender; a message has no other.
      this._refuse('from');
    }
    if (wire.to.length > SMS_HUAWEI_MAX_RECIPIENTS) {
      this._refuse('to');
    }
    if (wire.sendAt !== undefined) {
      this._refuse('send-at');
    }
    if (wire.validityMs !== undefined) {
      this._refuse('validity');
    }
    if (
      reference !== undefined &&
      (reference.length > MAX_EXTEND || EXTEND_REFUSED.test(reference))
    ) {
      this._refuse('reference');
    }
    const params = this._paramsOf(template);
    const form: [string, string | undefined][] = [
      ['from', channel],
      // E.164 with its +, comma-separated.
      ['to', wire.to.join(',')],
      ['templateId', template.id],
      ['templateParas', params.length === 0 ? undefined : JSON.stringify(params)],
      ['statusCallback', statusCallback],
      ['signature', signature],
      ['extend', reference],
    ];
    return new URLSearchParams(
      form.filter((e): e is [string, string] => e[1] !== undefined),
    ).toString();
  }

  /**
   * `templateParas` of a template: the values of its variables `${1}`, `${2}`, ... in their order,
   * from the keys `"1"`, `"2"`, ... of its `data`.
   * @throws {SmsInvalidError} for a key that is no number, or numbers with a gap.
   */
  private _paramsOf(template: SmsTemplate): string[] {
    const entries = Object.entries(template.data ?? {});
    if (entries.some(([key]) => !VARIABLE.test(key))) {
      this._refuse('template');
    }
    const sorted = entries.sort(([a], [b]) => Number(a) - Number(b));
    if (sorted.some(([key], index) => Number(key) !== index + 1)) {
      this._refuse('template');
    }
    return sorted.map(([, value]) => value);
  }

  /** The `result` items of an answer. */
  private _itemsOf(answer: HuaweiAnswer): readonly HuaweiItem[] {
    return Array.isArray(answer.result) ? (answer.result as readonly HuaweiItem[]) : [];
  }

  /** The status of the first number of an answer. */
  private _firstStatusOf(answer: HuaweiAnswer): unknown {
    return this._itemsOf(answer)[0]?.status;
  }

  /**
   * The result of every recipient from `result`: `000000` took it (`smsMsgId` its id), another
   * status refused it.
   * @throws {SmsProviderError} without a status for a recipient; the class of the first status
   * when Huawei refused every recipient.
   */
  private _resultsOf(wire: WireSms, answer: HuaweiAnswer): SmsRecipientResult[] {
    const items = this._itemsOf(answer);
    const results = wire.to.map((to): SmsRecipientResult => {
      const item = items.find((i) => i.originTo === to);
      if (item === undefined) {
        throw new SmsProviderError({ connection: this.name, driver: this.tech, op: 'send' });
      }
      const status = typeof item.status === 'string' ? item.status : 'unknown';
      if (status !== OK) {
        return { to, isAccepted: false, reason: status };
      }
      const id = item.smsMsgId;
      return typeof id === 'string' && id !== ''
        ? { to, isAccepted: true, messageId: id }
        : { to, isAccepted: true };
    });
    const [first] = results;
    if (first?.reason !== undefined && results.every((r) => !r.isAccepted)) {
      // Every number refused: the error of the first status.
      const cls = this._classOfCode(first.reason) ?? SmsRejectedError;
      throw new cls({ connection: this.name, driver: this.tech, op: 'send', reason: first.reason });
    }
    return results;
  }
}
