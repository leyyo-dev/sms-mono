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
  type WireReport,
  type WireSms,
  type SmsTransport,
} from '@leyyo/sms';
import { webhookHmac } from '@leyyo/webhook-signature';
import {
  HttpClient,
  HttpClientCanceledError,
  HttpClientNetworkError,
  HttpClientTimeoutError,
} from '@leyyo/http';
import {
  SMS_TWILIO_BASE_URL,
  SmsTwilioConfig,
  type SmsTwilioOptions,
} from './config/twilio.config.ts';

/** The setup of `SmsTwilio`: `.configure(...)`, `.attach()`. */
export class SmsTwilioSetup extends SmsSetup<SmsTwilio, SmsTwilioOptions> {}

/** The answer of `POST .../Messages.json`, and the body of Twilio's errors. */
interface TwilioAnswer {
  readonly sid?: unknown;
  readonly num_segments?: unknown;
  readonly code?: unknown;
}

/** The longest `ValidityPeriod`, in seconds: 10 hours. */
const MAX_VALIDITY_S = 36_000;

/** How far ahead `SendAt` may be: at least 15 minutes, at most 35 days. */
const MIN_SCHEDULE_MS = 15 * 60 * 1000;
const MAX_SCHEDULE_MS = 35 * 24 * 60 * 60 * 1000;

/** An SID of Twilio: two letters and 32 hex digits; it is a part of the URL. */
const ACCOUNT_SID = /^AC[0-9a-fA-F]{32}$/;

/**
 * The statuses of Twilio's status callbacks (`MessageStatus`); the inbound ones (`receiving`,
 * `received`) are no delivery reports.
 */
const REPORT_STATUSES: Readonly<Record<string, SmsReportStatus>> = {
  accepted: 'queued',
  scheduled: 'queued',
  queued: 'queued',
  sending: 'queued',
  sent: 'sent',
  delivered: 'delivered',
  read: 'delivered',
  undelivered: 'failed',
  failed: 'failed',
  canceled: 'failed',
  partially_delivered: 'failed',
};

/** Twilio's error codes (`code` of its answer) that say more than the status. */
const CODES: Readonly<Partial<Record<number, SmsErrorClass>>> = {
  20003: SmsAuthenticationError, // authentication failed
  20005: SmsAuthenticationError, // the account is not active
  20404: SmsAuthenticationError, // the account (of the URL) was not found
  20429: SmsQuotaError, // too many requests
  21211: SmsInvalidNumberError, // an invalid To number
  21212: SmsAuthenticationError, // an invalid From number
  21408: SmsAuthenticationError, // sending to the region is not enabled
  21606: SmsAuthenticationError, // From is not a message-capable number of the account
  21608: SmsAuthenticationError, // a trial account sends only to verified numbers
  21610: SmsRejectedError, // the recipient unsubscribed (STOP)
  21611: SmsQuotaError, // From has too many queued messages
  21612: SmsInvalidNumberError, // To cannot be reached by SMS
  21614: SmsInvalidNumberError, // To is not a mobile number
  21617: SmsRejectedError, // the body is longer than 1,600 characters
  21659: SmsAuthenticationError, // From is not a Twilio number
};

/**
 * Twilio over its Messages API (`POST /2010-04-01/Accounts/{AccountSid}/Messages.json`), through
 * `HttpClient` of `@leyyo/http`, without the SDK: a form body, Basic authentication of the account
 * or of an API key. `SmsTwilio.configure(SMS_TWILIO_CONFIG)` reads `SMS_TWILIO_*`,
 * `.configure({ accountSid, authToken })` takes the options. The application attaches an
 * http-client provider (`@leyyo/http-fetch`).
 *
 * Twilio takes one recipient per call, so a message to several goes as several calls
 * (`deliverEach`); a number Twilio refuses is a refused result. Templates, references and tags are
 * not sent (a template is refused, the others dropped). Opening makes no call.
 */
export class SmsTwilio extends SmsBase<HttpClient, SmsTwilioOptions> {
  /** The setup of a Twilio connection; `main` without a name. */
  static create(name?: string): SmsTwilioSetup {
    return new SmsTwilioSetup(
      name,
      (settings, n, _library, hooks) => new SmsTwilio(n, settings, hooks),
      SmsTwilioConfig,
    );
  }

  protected constructor(
    name: string,
    settings: SmsSettings<SmsTwilioOptions, SmsTwilioOptions>,
    hooks: HookSet<SmsHook> | undefined,
  ) {
    super('twilio', name, settings, undefined, hooks);
  }

  /**
   * The address the driver calls, for the transport policy of `@leyyo/core` (common-1660): an
   * address given in the options; the default one is the provider's `https` address.
   */
  protected override transportOf(options: SmsTwilioOptions): readonly SmsTransport[] {
    return options.baseUrl === undefined ? [] : [{ address: options.baseUrl }];
  }

  /**
   * Creates the client; makes no call (a restricted API key may read nothing but what it sends).
   * @throws {DeveloperError} `leyyo.sms.twilio.missing-credentials`,
   * `leyyo.sms.twilio.invalid-account`.
   */
  protected open(): Promise<HttpClient> {
    const { accountSid, authToken, apiKeySid, apiKeySecret, baseUrl, callTimeoutMs } =
      this.resolved();
    if (!ACCOUNT_SID.test(accountSid)) {
      throw new DeveloperError(
        'leyyo.sms.twilio.invalid-account',
        'The account of a Twilio connection is an Account SID',
        {
          connection: this.name,
          driver: this.tech,
          hint: 'The Account SID (AC and 32 hex digits) is a part of the address of every call.',
          fix: 'Give the Account SID of the Twilio console: SMS_TWILIO_ACCOUNT_SID=AC...',
        },
      );
    }
    const password = apiKeySid === undefined ? authToken : apiKeySecret;
    if (password === undefined || password === '') {
      throw new DeveloperError(
        'leyyo.sms.twilio.missing-credentials',
        'A Twilio connection needs the Auth Token, or an API key with its secret',
        {
          connection: this.name,
          driver: this.tech,
          hint: 'Twilio takes Basic authentication of the account (its Auth Token) or of an API key (its SID and secret).',
          fix: 'Give SMS_TWILIO_AUTH_TOKEN, or SMS_TWILIO_API_KEY_SID with SMS_TWILIO_API_KEY_SECRET.',
        },
      );
    }
    const timeoutMs = callTimeoutMs ?? SMS_CALL_TIMEOUT_MS;
    return Promise.resolve(
      new HttpClient({
        ...this.insecureOption(),
        name: 'twilio',
        baseUrl: baseUrl ?? SMS_TWILIO_BASE_URL,
        // A third party: no correlation id, no baggage; only its own credentials.
        shouldSendCorrelationId: false,
        shouldPropagate: false,
        basicAuth: { user: apiKeySid ?? accountSid, password },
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
    const path = `2010-04-01/Accounts/${this.resolved().accountSid}/Messages.json`;
    return this.deliverEach(wire, signal, async (to, each) => {
      const { body } = await native.post<TwilioAnswer | undefined>(path, this._formOf(wire, to), {
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        signal: each,
        retry: false,
      });
      return this._resultOf(to, body);
    });
  }

  /**
   * A status callback (a form): `X-Twilio-Signature` is the base64 HMAC-SHA1, keyed with the Auth
   * Token, of the address Twilio called (`statusCallback` of the options, else the address of the
   * notification) and every field, sorted by name, each name followed by its value; compared in
   * constant time. Inbound statuses give no report.
   * @see https://www.twilio.com/docs/usage/webhooks/webhooks-security
   */
  protected override reportsOf(wire: WireReport): readonly SmsReport[] {
    const { authToken, statusCallback } = this.resolved();
    const url = statusCallback ?? wire.url;
    if (authToken === undefined || authToken === '' || url === undefined) {
      throw new DeveloperError(
        'leyyo.sms.twilio.report-setup',
        'Twilio status callbacks need the Auth Token and the callback address',
        {
          connection: this.name,
          driver: this.tech,
          hint: 'Twilio signs a callback with the Auth Token over the address it called; both are needed to check it.',
          fix: 'Set SMS_TWILIO_AUTH_TOKEN and SMS_TWILIO_STATUS_CALLBACK (or give the address of the notification).',
        },
      );
    }
    const fields = this.reportFormOf(wire);
    const signed =
      url +
      Object.keys(fields)
        .sort()
        .map((k) => `${k}${fields[k] ?? ''}`)
        .join('');
    const expected = webhookHmac.hmac('sha1', authToken, signed, 'base64');
    if (!webhookHmac.isEqual(expected, wire.headers['x-twilio-signature'])) {
      throw this.refuseReport('X-Twilio-Signature does not match');
    }
    const providerStatus = fields['MessageStatus'] ?? fields['SmsStatus'] ?? '';
    const messageId = fields['MessageSid'] ?? fields['SmsSid'];
    const status = REPORT_STATUSES[providerStatus];
    if (status === undefined || messageId === undefined) {
      return [];
    }
    const errorCode = fields['ErrorCode'];
    return [
      {
        messageId,
        ...(fields['To'] === undefined ? {} : { to: fields['To'] }),
        status,
        providerStatus,
        ...(errorCode === undefined || errorCode === '' ? {} : { reason: errorCode }),
      },
    ];
  }

  protected override errorReasonOf(e: unknown): string | undefined {
    const answer = e instanceof BaseError ? e.sensitive['body'] : undefined;
    const code =
      typeof answer === 'object' && answer !== null && 'code' in answer ? answer.code : undefined;
    return typeof code === 'number' ? String(code) : undefined;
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
      typeof answer === 'object' && answer !== null && 'code' in answer ? answer.code : undefined;
    const byCode = typeof code === 'number' ? CODES[code] : undefined;
    if (byCode !== undefined) {
      return byCode;
    }
    const status = e.params['status'];
    return typeof status === 'number' ? this.classOfStatus(status) : undefined;
  }

  /**
   * What the Messages API cannot take, refused before the call.
   * @throws {SmsInvalidError} with the `field`.
   */
  private _check(wire: WireSms): void {
    const { messagingServiceSid } = this.resolved();
    const refuse = (field: string): never => {
      throw new SmsInvalidError({ connection: this.name, driver: this.tech, op: 'send', field });
    };
    if (wire.template !== undefined) {
      // Twilio's Content templates are not mapped; the text is sent as it is.
      refuse('template');
    }
    if (wire.from === undefined && messagingServiceSid === undefined) {
      refuse('from');
    }
    if (wire.validityMs !== undefined && Math.ceil(wire.validityMs / 1000) > MAX_VALIDITY_S) {
      refuse('validity');
    }
    if (wire.sendAt !== undefined) {
      const ahead = wire.sendAt.getTime() - Date.now();
      if (messagingServiceSid === undefined || ahead < MIN_SCHEDULE_MS || ahead > MAX_SCHEDULE_MS) {
        refuse('send-at');
      }
    }
  }

  /** The form of one recipient: `To`, the sender, `Body` and the optional fields. */
  private _formOf(wire: WireSms, to: string): string {
    const { messagingServiceSid, statusCallback, smartEncoded } = this.resolved();
    const fields: Record<string, string | undefined> = {
      To: to,
      From: wire.from?.value,
      MessagingServiceSid: messagingServiceSid,
      Body: wire.text,
      ValidityPeriod:
        wire.validityMs === undefined ? undefined : String(Math.ceil(wire.validityMs / 1000)),
      SendAt: wire.sendAt?.toISOString(),
      ScheduleType: wire.sendAt === undefined ? undefined : 'fixed',
      StatusCallback: statusCallback,
      SmartEncoded: smartEncoded === undefined ? undefined : String(smartEncoded),
    };
    const form = new URLSearchParams();
    for (const [name, value] of Object.entries(fields)) {
      if (value !== undefined) {
        form.append(name, value);
      }
    }
    return form.toString();
  }

  /**
   * The result of one recipient: its `sid` and `num_segments` (a string, `"0"` until a Messaging
   * Service picks a sender).
   * @throws {SmsProviderError} for an answer without a `sid`.
   */
  private _resultOf(to: string, body: TwilioAnswer | undefined): SmsRecipientResult {
    const sid = body?.sid;
    if (typeof sid !== 'string' || sid === '') {
      throw new SmsProviderError({ connection: this.name, driver: this.tech, op: 'send' });
    }
    const segments = Number(body?.num_segments);
    return {
      to,
      isAccepted: true,
      messageId: sid,
      ...(Number.isInteger(segments) && segments > 0 ? { segments } : {}),
    };
  }
}
