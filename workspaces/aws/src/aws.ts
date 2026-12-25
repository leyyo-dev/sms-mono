import { DeveloperError, type HookSet } from '@leyyo/core';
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
import { awsCredentials } from '@leyyo/cloud-aws';
import type * as Pinpoint from '@aws-sdk/client-pinpoint-sms-voice-v2';
import type {
  PinpointSMSVoiceV2Client,
  PinpointSMSVoiceV2ClientConfig,
  SendTextMessageCommandInput,
} from '@aws-sdk/client-pinpoint-sms-voice-v2';
import { SmsAwsConfig, type SmsAwsOptions } from './config/aws.config.ts';
import { SnsVerifier } from './sns-verifier.ts';

/**
 * The library's own options of `.native(...)`: the SDK's client config (`credentials` as a
 * provider, `logger`, `useFipsEndpoint`, ...). The region, the endpoint, the credentials of the
 * options, the attempts and the request handler are the driver's; given here, they are overridden
 * and the start warns.
 */
export type SmsAwsNative = PinpointSMSVoiceV2ClientConfig;

/** The setup of `SmsAws`: `.configure(...)`, `.native(...)` with the SDK's config, `.attach()`. */
export class SmsAwsSetup extends SmsSetup<SmsAws, SmsAwsOptions, SmsAwsOptions, SmsAwsNative> {}

/** How long the connect of a request may take when the options give no `connectTimeoutMs`. */
const CONNECT_TIMEOUT_MS = 10_000;

/** The keys of `.native(...)` the driver sets. */
const OWNED: readonly string[] = ['region', 'endpoint', 'maxAttempts', 'requestHandler'];

/** The shortest and the longest `TimeToLive`, in seconds: 5 seconds to 72 hours. */
const MIN_TTL_S = 5;
const MAX_TTL_S = 259_200;

/** The longest `MessageBody`, in characters. */
const MAX_BODY = 1600;

/** What `OriginationIdentity` takes: no spaces, so a sender id with one is refused. */
const ORIGINATION = /^[A-Za-z0-9_:/+-]{1,256}$/;

/** The most entries of `Context`, and the longest key and value. */
const MAX_CONTEXT = 5;
const MAX_CONTEXT_KEY = 100;
const MAX_CONTEXT_VALUE = 1000;

/** The key of the message's reference in `Context`. */
const REFERENCE_KEY = 'reference';

/**
 * The errors of the API by their name and their `Reason` (`{name}:{Reason}`), checked before the
 * name alone: a reason says more than the exception.
 */
const REASONS: Readonly<Record<string, SmsErrorClass>> = {
  // The recipient.
  'ConflictException:DESTINATION_PHONE_NUMBER_OPTED_OUT': SmsRejectedError,
  'ConflictException:DESTINATION_PHONE_NUMBER_BLOCKED_BY_PROTECT_NUMBER_OVERRIDE': SmsRejectedError,
  'ConflictException:DESTINATION_COUNTRY_BLOCKED_BY_PROTECT_CONFIGURATION': SmsInvalidNumberError,
  'ValidationException:DESTINATION_COUNTRY_BLOCKED': SmsInvalidNumberError,
  'ValidationException:COUNTRY_NOT_ENABLED': SmsInvalidNumberError,
  'ValidationException:INTERNATIONAL_SENDING_NOT_SUPPORTED': SmsInvalidNumberError,
  // A sandbox account sends only to verified numbers.
  'ConflictException:DESTINATION_PHONE_NUMBER_NOT_VERIFIED': SmsAuthenticationError,
  // The sender and the account's setup.
  'ConflictException:NO_ORIGINATION_IDENTITIES_FOUND': SmsAuthenticationError,
  'ConflictException:RESOURCE_NOT_ACTIVE': SmsAuthenticationError,
  'ConflictException:NUMBER_CAPABILITIES_MISMATCH': SmsAuthenticationError,
  'ConflictException:MESSAGE_TYPE_MISMATCH': SmsAuthenticationError,
  'ConflictException:KEYWORD_MISMATCH': SmsAuthenticationError,
  'ValidationException:SENDER_ID_NOT_REGISTERED': SmsAuthenticationError,
  'ValidationException:SENDER_ID_NOT_SUPPORTED': SmsAuthenticationError,
  'ValidationException:SENDER_ID_REQUIRES_REGISTRATION': SmsAuthenticationError,
  'ValidationException:INVALID_IDENTITY_FOR_DESTINATION_COUNTRY': SmsAuthenticationError,
  'ValidationException:RESOURCE_NOT_ACCESSIBLE': SmsAuthenticationError,
  // A limit of the account.
  'ValidationException:PRICE_OVER_THRESHOLD': SmsQuotaError,
  'ValidationException:REQUESTED_SPEND_LIMIT_HIGHER_THAN_SERVICE_LIMIT': SmsQuotaError,
};

/** The error names of the API and of AWS (`name` of the SDK's error) and their classes. */
const NAMES: Readonly<Record<string, SmsErrorClass>> = {
  // The message: another refusal.
  ValidationException: SmsRejectedError,
  ConflictException: SmsRejectedError,
  // The setup: the sender, the configuration set, the account, the credentials.
  ResourceNotFoundException: SmsAuthenticationError,
  AccessDeniedException: SmsAuthenticationError,
  UnrecognizedClientException: SmsAuthenticationError,
  InvalidClientTokenId: SmsAuthenticationError,
  InvalidSignatureException: SmsAuthenticationError,
  SignatureDoesNotMatch: SmsAuthenticationError,
  ExpiredTokenException: SmsAuthenticationError,
  IncompleteSignature: SmsAuthenticationError,
  MissingAuthenticationToken: SmsAuthenticationError,
  CredentialsProviderError: SmsAuthenticationError,
  // A limit of the account.
  ServiceQuotaExceededException: SmsQuotaError,
  ThrottlingException: SmsQuotaError,
  // AWS itself.
  ServiceUnavailable: SmsUnavailableError,
  ServiceUnavailableException: SmsUnavailableError,
  InternalServerException: SmsProviderError,
  InternalFailure: SmsProviderError,
  // The SDK's own time limit, and the signal of the send.
  TimeoutError: SmsTimeoutError,
  AbortError: SmsTimeoutError,
};

/**
 * The hosts of Amazon SNS a certificate or a confirmation may be on: the regional endpoint of the
 * `aws`, `aws-us-gov` (`sns.<region>.amazonaws.com`) and `aws-cn` (`.amazonaws.com.cn`)
 * partitions, the default pattern of the message validator of AWS.
 */
const SNS_HOST = /^sns\.[a-z0-9-]{3,}\.amazonaws\.com(\.cn)?$/;

/** `messageStatus` of an event of End User Messaging SMS and where the message stands. */
const AWS_STATUSES: Readonly<Record<string, SmsReportStatus>> = {
  // Accepted or queued at AWS.
  ACCEPTED: 'queued',
  QUEUED: 'queued',
  // On its way: sent, in delivery, accepted by the carrier.
  SENT: 'sent',
  PENDING: 'sent',
  SUCCESSFUL: 'sent',
  // On the recipient's device.
  DELIVERED: 'delivered',
  // Not delivered.
  FAILED: 'failed',
  UNREACHABLE: 'failed',
  CARRIER_UNREACHABLE: 'failed',
  TTL_EXPIRED: 'expired',
  // Refused: the number, the body, a block of the device, the carrier or the account.
  INVALID: 'rejected',
  INVALID_MESSAGE: 'rejected',
  BLOCKED: 'rejected',
  CARRIER_BLOCKED: 'rejected',
  SPAM: 'rejected',
  UNROUTABLE: 'rejected',
  PROTECT_BLOCKED: 'rejected',
  UNKNOWN: 'unknown',
};

/** The statuses whose description is no reason of a failure. */
const FINE: ReadonlySet<SmsReportStatus> = new Set(['queued', 'sent', 'delivered']);

/**
 * AWS End User Messaging SMS (formerly Amazon Pinpoint SMS and Voice, v2) over `SendTextMessage`,
 * through the AWS SDK (`@aws-sdk/client-pinpoint-sms-voice-v2`): the API needs SigV4 signing,
 * which only the SDK does well (`docs/design.md`). `SmsAws.configure(SMS_AWS_CONFIG)` reads
 * `SMS_AWS_*`, `.configure({ region })` takes the options.
 *
 * `SendTextMessage` takes one recipient, so a message to several goes as several calls
 * (`deliverEach`); a number AWS refuses is a refused result. Templates and scheduling are refused
 * (the API has neither); the reference and the tags go into `Context`. Opening makes no call (a
 * sending-only policy may allow nothing else), so `ping` only checks that the connection is open.
 * The SDK tries every call once.
 */
export class SmsAws extends SmsBase<PinpointSMSVoiceV2Client, SmsAwsOptions> {
  /** The SDK's config of `.native(...)`. */
  private readonly _options: SmsAwsNative;
  /** The module of the SDK, loaded by the first open: importing the driver loads no SDK. */
  private _sdk: typeof Pinpoint | undefined;

  /**
   * The address the driver calls, for the transport policy of `@leyyo/core` (common-1660): an
   * address given in the options; the default one is the provider's `https` address.
   */
  protected override transportOf(options: SmsAwsOptions): readonly SmsTransport[] {
    return options.endpoint === undefined ? [] : [{ address: options.endpoint }];
  }

  /** The verifier of the Amazon SNS messages of the delivery reports, with its certificates. */
  private _sns: SnsVerifier | undefined;

  /**
   * The events of a configuration set's Amazon SNS event destination, posted by an HTTP/S
   * subscription of the topic (raw message delivery off): the topic is `reportTopicArn`, the
   * signature of the SNS message holds (`SignatureVersion` 1 or 2, the certificate of
   * `SigningCertURL` from an Amazon SNS host), then a `Notification` gives the report of its SMS
   * event (`Message`), a `SubscriptionConfirmation` is confirmed with a `GET` of its
   * `SubscribeURL` and gives none, as an `UnsubscribeConfirmation` (which is never visited).
   * @throws {DeveloperError} `leyyo.sms.aws.missing-report-topic`.
   * @see https://docs.aws.amazon.com/sns/latest/dg/sns-verify-signature-of-message.html
   * @see https://docs.aws.amazon.com/sms-voice/latest/userguide/configuration-sets-event-format.html
   */
  protected override async reportsOf(wire: WireReport): Promise<readonly SmsReport[]> {
    const { reportTopicArn } = this.resolved();
    if (reportTopicArn === undefined || reportTopicArn === '') {
      throw new DeveloperError(
        'leyyo.sms.aws.missing-report-topic',
        'Delivery reports of AWS need the ARN of their Amazon SNS topic',
        {
          connection: this.name,
          driver: this.tech,
          hint: 'Amazon SNS signs the messages of every topic of every account alike; only the topic tells the reports of this account from a message somebody else published.',
          fix: "Set reportTopicArn (SMS_AWS_REPORT_TOPIC_ARN) to the ARN of the topic of the configuration set's event destination.",
        },
      );
    }
    if (wire.headers['x-amz-sns-rawdelivery'] === 'true') {
      throw this.refuseReport('raw message delivery: the message carries no signature');
    }
    const message = this.reportJsonOf(wire);
    if (message['TopicArn'] !== reportTopicArn) {
      throw this.refuseReport('the TopicArn is not reportTopicArn');
    }
    this._sns ??= new SnsVerifier(
      (reason) => this.refuseReport(reason),
      (url) => this.isSnsUrl(url),
    );
    const type = await this._sns.verify(message);
    if (type === 'SubscriptionConfirmation') {
      await this._sns.confirm(message['SubscribeURL']);
    }
    return type === 'Notification' ? this._reportsOfEvent(message['Message']) : [];
  }

  /**
   * Whether an address named by an Amazon SNS message (its certificate, its confirmation) may be
   * called: `https` on the regional endpoint of Amazon SNS (`sns.<region>.amazonaws.com`, also
   * `.amazonaws.com.cn`), on the default port. The body of a webhook names the address, so
   * anything else would let its sender choose the key that verifies it, or a host this server
   * calls. A test lets its fake through.
   */
  protected isSnsUrl(url: URL): boolean {
    return url.protocol === 'https:' && url.port === '' && SNS_HOST.test(url.hostname);
  }

  /**
   * The report of the event in `Message` of a notification: a `TEXT_*` event of End User
   * Messaging SMS with its `messageId`; none for anything else (a voice or MMS event, a message
   * that is no event).
   */
  private _reportsOfEvent(message: unknown): readonly SmsReport[] {
    let event: unknown;
    try {
      event = JSON.parse(String(message));
    } catch {
      return [];
    }
    if (typeof event !== 'object' || event === null) {
      return [];
    }
    const fields = event as Readonly<Record<string, unknown>>;
    const text = (name: string): string | undefined => {
      const value = fields[name];
      return typeof value === 'string' && value !== '' ? value : undefined;
    };
    const eventType = text('eventType');
    const messageId = text('messageId');
    if (eventType?.startsWith('TEXT_') !== true || messageId === undefined) {
      return [];
    }
    const to = text('destinationPhoneNumber');
    const providerStatus = text('messageStatus') ?? eventType.slice('TEXT_'.length);
    const status = AWS_STATUSES[providerStatus] ?? 'unknown';
    const description = text('messageStatusDescription');
    const timestamp = fields['eventTimestamp'];
    const at = typeof timestamp === 'number' ? new Date(timestamp) : undefined;
    return [
      {
        messageId,
        ...(to === undefined ? {} : { to }),
        status,
        providerStatus,
        ...(FINE.has(status) || description === undefined ? {} : { reason: description }),
        ...(at === undefined || Number.isNaN(at.getTime()) ? {} : { at: at.toISOString() }),
      },
    ];
  }

  /** The setup of an AWS End User Messaging SMS connection; `main` without a name. */
  static create(name?: string): SmsAwsSetup {
    return new SmsAwsSetup(
      name,
      (settings, n, library, hooks) => new SmsAws(n, settings, library, hooks),
      SmsAwsConfig,
    );
  }

  protected constructor(
    name: string,
    settings: SmsSettings<SmsAwsOptions, SmsAwsOptions>,
    library: SmsAwsNative | undefined,
    hooks: HookSet<SmsHook> | undefined,
  ) {
    super('aws', name, settings, library, hooks);
    this._options = library ?? {};
  }

  protected async open(): Promise<PinpointSMSVoiceV2Client> {
    const options = this.resolved();
    const { region, endpoint } = options;
    const credentials = awsCredentials.sdkProviderOf(options);
    this.warnOwned(this._options, credentials === undefined ? OWNED : [...OWNED, 'credentials']);
    const connectMs = options.connectTimeoutMs ?? CONNECT_TIMEOUT_MS;
    const callMs = options.callTimeoutMs ?? SMS_CALL_TIMEOUT_MS;
    // Loaded on the first open: an application whose connection never opens never loads the SDK.
    this._sdk ??= await import('@aws-sdk/client-pinpoint-sms-voice-v2');
    const { PinpointSMSVoiceV2Client } = this._sdk;
    return new PinpointSMSVoiceV2Client({
      ...this._options,
      ...(region === undefined ? {} : { region }),
      ...(endpoint === undefined ? {} : { endpoint }),
      ...(credentials === undefined ? {} : { credentials }),
      // A send that failed may have been delivered: sending again is the caller's choice.
      maxAttempts: 1,
      requestHandler: {
        ...(connectMs === 0 ? {} : { connectionTimeout: connectMs }),
        ...(callMs === 0 ? {} : { requestTimeout: callMs }),
      },
    });
  }

  /**
   * The module of the SDK, loaded by the open.
   * @throws {SmsUnavailableError} before the first open.
   */
  private _loaded(): typeof Pinpoint {
    if (this._sdk === undefined) {
      throw new SmsUnavailableError({ connection: this.name, driver: this.tech, op: 'send' });
    }
    return this._sdk;
  }

  protected disconnect(native: PinpointSMSVoiceV2Client): Promise<void> {
    native.destroy();
    return Promise.resolve();
  }

  protected deliver(
    native: PinpointSMSVoiceV2Client,
    wire: WireSms,
    signal: AbortSignal,
  ): Promise<SmsDelivery> {
    this._check(wire);
    const input = this._inputOf(wire);
    const { SendTextMessageCommand } = this._loaded();
    return this.deliverEach(wire, signal, async (to, each) => {
      if (this._options.signer === undefined) {
        // The SDK shares one read between the calls: each waits for it here, so its limit counts
        // for itself alone, and its recipient is `unsent` until the credentials are there.
        await this.preparing(() => native.config.credentials());
      }
      const answer = await native.send(
        new SendTextMessageCommand({ ...input, DestinationPhoneNumber: to }),
        { abortSignal: each },
      );
      return this._resultOf(to, answer.MessageId);
    });
  }

  protected override errorReasonOf(e: unknown): string | undefined {
    if (typeof e !== 'object' || e === null) {
      return undefined;
    }
    // The `Reason` of an exception says more than its name (`DESTINATION_PHONE_NUMBER_OPTED_OUT`).
    if ('Reason' in e && typeof e.Reason === 'string') {
      return e.Reason;
    }
    return 'name' in e && typeof e.name === 'string' ? e.name : undefined;
  }

  protected errorClassOf(e: unknown): SmsErrorClass | undefined {
    if (typeof e !== 'object' || e === null) {
      return undefined;
    }
    if ('code' in e && this.isNetworkCode(e.code)) {
      return SmsUnavailableError;
    }
    const name = 'name' in e && typeof e.name === 'string' ? e.name : undefined;
    if (name !== undefined) {
      const byReason = this._classOfReason(e, name);
      if (byReason !== undefined) {
        return byReason;
      }
      const byName = NAMES[name];
      if (byName !== undefined) {
        return byName;
      }
    }
    // An error of the service the SDK does not know: its status.
    const status =
      '$metadata' in e && typeof e.$metadata === 'object' && e.$metadata !== null
        ? (e.$metadata as { readonly httpStatusCode?: unknown }).httpStatusCode
        : undefined;
    return typeof status === 'number' ? this.classOfStatus(status) : undefined;
  }

  /**
   * The class of an error by its `Reason`, and of a `ValidationException` that names the
   * destination number among its `Fields`.
   */
  private _classOfReason(e: object, name: string): SmsErrorClass | undefined {
    const reason = 'Reason' in e && typeof e.Reason === 'string' ? e.Reason : undefined;
    const byReason = reason === undefined ? undefined : REASONS[`${name}:${reason}`];
    if (byReason !== undefined) {
      return byReason;
    }
    if (name !== 'ValidationException' || !('Fields' in e) || !Array.isArray(e.Fields)) {
      return undefined;
    }
    const fields: readonly unknown[] = e.Fields;
    const isNumber = fields.some(
      (f) =>
        typeof f === 'object' && f !== null && 'Name' in f && f.Name === 'DestinationPhoneNumber',
    );
    return isNumber ? SmsInvalidNumberError : undefined;
  }

  /**
   * What `SendTextMessage` cannot take, refused before the call.
   * @throws {SmsInvalidError} with the `field`.
   */
  private _check(wire: WireSms): void {
    const refuse = (field: string): never => {
      throw new SmsInvalidError({ connection: this.name, driver: this.tech, op: 'send', field });
    };
    if (wire.template !== undefined) {
      // The API sends a text only; its templates are not those of the SMS API.
      refuse('template');
    }
    if (wire.text !== undefined && wire.text.length > MAX_BODY) {
      refuse('text');
    }
    if (wire.from !== undefined && !ORIGINATION.test(wire.from.value)) {
      // A sender id with a space.
      refuse('from');
    }
    if (wire.sendAt !== undefined) {
      refuse('send-at');
    }
    if (wire.validityMs !== undefined) {
      const seconds = Math.ceil(wire.validityMs / 1000);
      if (seconds < MIN_TTL_S || seconds > MAX_TTL_S) {
        refuse('validity');
      }
    }
  }

  /** The input of `SendTextMessage` without its recipient. */
  private _inputOf(wire: WireSms): Omit<SendTextMessageCommandInput, 'DestinationPhoneNumber'> {
    const options = this.resolved();
    const origination = wire.from?.value ?? options.originationIdentity;
    const context = this._contextOf(wire);
    return {
      ...(origination === undefined ? {} : { OriginationIdentity: origination }),
      ...(wire.text === undefined ? {} : { MessageBody: wire.text }),
      ...(options.messageType === undefined ? {} : { MessageType: options.messageType }),
      ...(options.configurationSetName === undefined
        ? {}
        : { ConfigurationSetName: options.configurationSetName }),
      ...(options.maxPrice === undefined ? {} : { MaxPrice: options.maxPrice }),
      ...(options.keyword === undefined ? {} : { Keyword: options.keyword }),
      ...(options.protectConfigurationId === undefined
        ? {}
        : { ProtectConfigurationId: options.protectConfigurationId }),
      ...(options.isDryRun === undefined ? {} : { DryRun: options.isDryRun }),
      ...(wire.validityMs === undefined ? {} : { TimeToLive: Math.ceil(wire.validityMs / 1000) }),
      ...(Object.keys(context).length === 0 ? {} : { Context: context }),
    };
  }

  /**
   * `Context` of a message, which AWS writes to the events of its configuration set: the reference
   * as `reference`, then the tags (`kind=receipt` as the key and the value, `rental` as
   * `rental=true`), at most five entries. A tag that does not fit (a key with a space, too long, a
   * key already taken, a sixth entry) is dropped.
   */
  private _contextOf(wire: WireSms): Record<string, string> {
    const context: Record<string, string> = {};
    const add = (key: string, value: string): void => {
      if (
        Object.keys(context).length < MAX_CONTEXT &&
        context[key] === undefined &&
        /^\S+$/.test(key) &&
        key.length <= MAX_CONTEXT_KEY &&
        value !== '' &&
        value.length <= MAX_CONTEXT_VALUE &&
        value.trim() === value
      ) {
        context[key] = value;
      }
    };
    if (wire.reference !== undefined) {
      add(REFERENCE_KEY, wire.reference.trim());
    }
    for (const tag of wire.tags) {
      const at = tag.indexOf('=');
      if (at === -1) {
        add(tag.trim(), 'true');
      } else {
        add(tag.slice(0, at).trim(), tag.slice(at + 1).trim());
      }
    }
    return context;
  }

  /**
   * The result of one recipient: its `MessageId`.
   * @throws {SmsProviderError} for an answer without one.
   */
  private _resultOf(to: string, messageId: string | undefined): SmsRecipientResult {
    if (messageId === undefined || messageId === '') {
      throw new SmsProviderError({ connection: this.name, driver: this.tech, op: 'send' });
    }
    return { to, isAccepted: true, messageId };
  }
}
