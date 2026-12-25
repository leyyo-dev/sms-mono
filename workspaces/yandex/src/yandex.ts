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
  type SmsSettings,
  type SmsTransport,
  type WireSender,
  type WireSms,
} from '@leyyo/sms';
import {
  HttpClient,
  HttpClientCanceledError,
  HttpClientNetworkError,
  HttpClientTimeoutError,
  type HttpClientConfig,
} from '@leyyo/http';
import { awsSigV4Signer } from '@leyyo/http-signers';
import {
  SMS_YANDEX_BASE_URL,
  SMS_YANDEX_REGION,
  SmsYandexConfig,
  type SmsYandexOptions,
} from './config/yandex.config.ts';

/** The setup of `SmsYandex`: `.configure(...)`, `.attach()`. */
export class SmsYandexSetup extends SmsSetup<SmsYandex, SmsYandexOptions> {}

/** The longest text Cloud Notification Service takes: 1,600 characters, 10 segments. */
export const SMS_YANDEX_MAX_TEXT = 1600;

/** The signing name of the service: the API is the one of Amazon SNS, whose clients sign for `sns`. */
const SERVICE = 'sns';

/** The country code of the numbers the service sends to: Russian numbers only. */
const RUSSIA = '+7';

/** The body is a form, as the docs' requests send it. */
const FORM = 'application/x-www-form-urlencoded; charset=utf-8';

/** How deep `MessageId` is looked for in an answer (`PublishResponse.PublishResult.MessageId`). */
const ID_DEPTH = 3;

/**
 * The error codes of Cloud Notification Service: the extended code (`SubCode` of a JSON answer)
 * and the code (`Code`). A channel that may not send is an authentication error: the account's
 * setup, not the message.
 */
const CODES: Readonly<Partial<Record<string, SmsErrorClass>>> = {
  // Extended codes.
  InvalidAttribute: SmsRejectedError,
  InvalidMessageAttribute: SmsRejectedError,
  MessageLimitExceeded: SmsRejectedError, // the message with its attributes is too large
  SMSBodyWithMixedWords: SmsRejectedError, // words of Latin and Cyrillic letters mixed
  SMSSandboxNumberNotVerified: SmsRejectedError, // the sandbox sends to verified numbers only
  InvalidPhoneNumberRegion: SmsInvalidNumberError, // a number outside Russia
  WrongSMSChannelState: SmsAuthenticationError, // the channel's state allows no sending
  SMSChannelIsBanned: SmsAuthenticationError,
  SMSChannelNotFound: SmsAuthenticationError,
  NoCredentials: SmsAuthenticationError, // no signature or token, or a malformed one
  Unauthenticated: SmsAuthenticationError,
  Unauthorized: SmsAuthenticationError, // not enough permissions
  AccountNotFound: SmsAuthenticationError, // the cloud is not found
  FolderNotFound: SmsAuthenticationError,
  TooManyRequests: SmsQuotaError,
  // Codes.
  InvalidParameter: SmsRejectedError,
  UserError: SmsRejectedError,
  AuthorizationError: SmsAuthenticationError,
  ThrottlingException: SmsQuotaError,
};

/**
 * Yandex Cloud Notification Service over its HTTP API (`Action=Publish` with a `PhoneNumber`,
 * compatible with Amazon SNS), through `HttpClient` of `@leyyo/http`, without the AWS SDK: a form
 * body, answered as JSON, authorized with an IAM token (`Authorization: Bearer`, the client's
 * `tokenProvider`) or with the static access key of a service account (AWS Signature V4 by
 * `awsSigV4Signer` of `@leyyo/http-signers`). `SmsYandex.configure(SMS_YANDEX_CONFIG)` reads
 * `SMS_YANDEX_*`, `.configure({ accessKeyId, secretAccessKey })` takes the options. The
 * application attaches an http-client provider (`@leyyo/http-fetch`).
 *
 * `Publish` takes one number, so every recipient goes as a call of its own (`deliverEach`),
 * answering its `MessageId` (an answer without one is a `SmsProviderError`). The service sends to Russian numbers only; another one, a template,
 * a send time, a validity and a sender that is no sender name are refused; the reference and the
 * tags are dropped. It posts no delivery reports (its logs go to Cloud Logging), so `report` is
 * not supported. Opening makes no call.
 */
export class SmsYandex extends SmsBase<HttpClient, SmsYandexOptions> {
  /** The setup of a Yandex connection; `main` without a name. */
  static create(name?: string): SmsYandexSetup {
    return new SmsYandexSetup(
      name,
      (settings, n, _library, hooks) => new SmsYandex(n, settings, hooks),
      SmsYandexConfig,
    );
  }

  protected constructor(
    name: string,
    settings: SmsSettings<SmsYandexOptions, SmsYandexOptions>,
    hooks: HookSet<SmsHook> | undefined,
  ) {
    super('yandex', name, settings, undefined, hooks);
  }

  /**
   * The address the driver calls, for the transport policy of `@leyyo/core` (common-1660): an
   * address given in the options; the default one is the provider's `https` address.
   */
  protected override transportOf(options: SmsYandexOptions): readonly SmsTransport[] {
    return options.baseUrl === undefined ? [] : [{ address: options.baseUrl }];
  }

  /**
   * Creates the client with the IAM token or the signature of the static access key; makes no
   * call.
   * @throws {DeveloperError} `leyyo.sms.yandex.missing-credentials`,
   * `leyyo.sms.yandex.repeated-credential`, `leyyo.sms.yandex.incomplete-access-key`.
   */
  protected open(): Promise<HttpClient> {
    const options = this.resolved();
    const timeoutMs = options.callTimeoutMs ?? SMS_CALL_TIMEOUT_MS;
    return Promise.resolve(
      new HttpClient({
        ...this.insecureOption(),
        name: 'yandex',
        baseUrl: (options.baseUrl ?? SMS_YANDEX_BASE_URL).replace(/\/+$/, ''),
        // A third party: no correlation id, no baggage.
        shouldSendCorrelationId: false,
        shouldPropagate: false,
        ...this._authOf(options),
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
    const from = this._check(wire);
    return this.deliverEach(wire, signal, async (to, each) => {
      const { body } = await native.post('/', this._formOf(wire, from, to), {
        headers: { 'Content-Type': FORM },
        signal: each,
        retry: false,
      });
      const messageId = this._idOf(body);
      if (messageId === undefined) {
        // The base needs the id of an accepted message.
        throw new SmsProviderError({
          connection: this.name,
          driver: this.tech,
          op: 'send',
          $sensitive: { body },
        });
      }
      return { to, isAccepted: true, messageId };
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
    const { subCode, code } = this._codesOf(e.sensitive['body']);
    const byCode =
      (subCode === undefined ? undefined : CODES[subCode]) ??
      (code === undefined ? undefined : CODES[code]);
    if (byCode !== undefined) {
      return byCode;
    }
    const status = e.params['status'];
    return typeof status === 'number' ? this.classOfStatus(status) : undefined;
  }

  /**
   * The extended code of an error answer (`InvalidPhoneNumberRegion`), else its code
   * (`InvalidParameter`): the `reason` of the mapped class.
   */
  protected override errorReasonOf(e: unknown): string | undefined {
    if (!(e instanceof BaseError)) {
      return undefined;
    }
    const { subCode, code } = this._codesOf(e.sensitive['body']);
    return subCode ?? code;
  }

  /** How the client authorizes: the token provider, the fixed token or the signer of the key. */
  private _authOf(options: SmsYandexOptions): Pick<HttpClientConfig, 'signer' | 'tokenProvider'> {
    const { tokenProvider, region } = options;
    const iamToken = this._textOf(options.iamToken);
    const accessKeyId = this._textOf(options.accessKeyId);
    const secretAccessKey = this._textOf(options.secretAccessKey);
    const hasKey = accessKeyId !== undefined || secretAccessKey !== undefined;
    const ways = [tokenProvider !== undefined, iamToken !== undefined, hasKey];
    const count = ways.filter(Boolean).length;
    if (count === 0) {
      throw new DeveloperError(
        'leyyo.sms.yandex.missing-credentials',
        'A Yandex Cloud connection needs an IAM token or a static access key',
        {
          connection: this.name,
          driver: this.tech,
          hint: 'Cloud Notification Service authorizes every call by an IAM token (Authorization: Bearer) or by the AWS Signature V4 of the static access key of a service account.',
          fix: 'Give SMS_YANDEX_ACCESS_KEY_ID and SMS_YANDEX_SECRET_ACCESS_KEY (a static access key of a service account with the editor role), a tokenProvider in code, or SMS_YANDEX_IAM_TOKEN for a short test.',
        },
      );
    }
    if (count > 1) {
      throw new DeveloperError(
        'leyyo.sms.yandex.repeated-credential',
        'A Yandex Cloud connection takes a token provider, an IAM token or a static access key, not several',
        {
          connection: this.name,
          driver: this.tech,
          hint: 'The client authorizes one way; with several it would be unclear which one the requests use.',
          fix: 'Keep one of: the tokenProvider of the options, SMS_YANDEX_IAM_TOKEN, or SMS_YANDEX_ACCESS_KEY_ID with SMS_YANDEX_SECRET_ACCESS_KEY.',
        },
      );
    }
    if (tokenProvider !== undefined) {
      return { tokenProvider: this.preparedToken(tokenProvider) };
    }
    if (iamToken !== undefined) {
      return { tokenProvider: () => iamToken };
    }
    if (accessKeyId === undefined || secretAccessKey === undefined) {
      throw new DeveloperError(
        'leyyo.sms.yandex.incomplete-access-key',
        'A static access key of Yandex Cloud has an ID and a secret key',
        {
          connection: this.name,
          driver: this.tech,
          hint: 'A request is signed with both parts of the static access key; one of them is missing.',
          fix: 'Give both SMS_YANDEX_ACCESS_KEY_ID and SMS_YANDEX_SECRET_ACCESS_KEY.',
        },
      );
    }
    return {
      signer: awsSigV4Signer({
        accessKeyId,
        secretAccessKey,
        region: this._textOf(region) ?? SMS_YANDEX_REGION,
        service: SERVICE,
      }),
    };
  }

  /**
   * What `Publish` cannot take, refused before the call; answers the sender name, if any.
   * @throws {SmsInvalidError} with the `field`.
   */
  private _check(wire: WireSms): WireSender | undefined {
    const refuse = (field: string): never => {
      throw new SmsInvalidError({ connection: this.name, driver: this.tech, op: 'send', field });
    };
    if (wire.template !== undefined) {
      // The service's templates are registered texts a message is matched to, not ids with data.
      refuse('template');
    }
    if ((wire.text ?? '').length > SMS_YANDEX_MAX_TEXT) {
      refuse('text');
    }
    if (wire.sendAt !== undefined) {
      // Publish has no send time.
      refuse('send-at');
    }
    if (wire.validityMs !== undefined) {
      // Publish has no validity for an SMS.
      refuse('validity');
    }
    if (wire.to.some((to) => !to.startsWith(RUSSIA))) {
      // Russian numbers only (`InvalidPhoneNumberRegion`).
      refuse('to');
    }
    if (wire.from !== undefined && wire.from.kind !== 'alphanumeric') {
      // `AWS.SNS.SMS.SenderID` is the sender's text name.
      refuse('from');
    }
    return wire.from;
  }

  /**
   * The form of one recipient: `Action=Publish`, the number, the text, the answer as JSON and the
   * attributes (`MessageAttributes.entry.N.key` / `.value`, a value as
   * `{"DataType":"String","StringValue":"..."}`).
   */
  private _formOf(wire: WireSms, from: WireSender | undefined, to: string): string {
    const form = new URLSearchParams({
      Action: 'Publish',
      ResponseFormat: 'JSON',
      PhoneNumber: to,
      Message: wire.text ?? '',
    });
    const attributes: [string, string | undefined][] = [
      ['AWS.SNS.SMS.SenderID', from?.value],
      ['AWS.SNS.SMS.SMSType', this.resolved().smsType],
    ];
    let index = 0;
    for (const [key, value] of attributes) {
      if (value !== undefined) {
        index++;
        form.append(`MessageAttributes.entry.${String(index)}.key`, key);
        form.append(
          `MessageAttributes.entry.${String(index)}.value`,
          JSON.stringify({ DataType: 'String', StringValue: value }),
        );
      }
    }
    return form.toString();
  }

  /**
   * The `MessageId` of an answer: of the JSON at its top or inside its result objects, or of the
   * `<MessageId>` element of an XML answer (the default format of the service).
   */
  private _idOf(answer: unknown): string | undefined {
    const body = this._decoded(answer);
    if (typeof body === 'string') {
      const parsed = this._jsonOf(body);
      if (parsed !== undefined) {
        return this._idIn(parsed, ID_DEPTH);
      }
      return this._textOf(/<MessageId>([^<]+)<\/MessageId>/.exec(body)?.[1]);
    }
    return this._idIn(body, ID_DEPTH);
  }

  /** `MessageId` of an object, or of the first object inside it that has one, `depth` levels down. */
  private _idIn(value: unknown, depth: number): string | undefined {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
      return undefined;
    }
    const own = 'MessageId' in value ? this._textOf(value.MessageId) : undefined;
    if (own !== undefined || depth === 0) {
      return own;
    }
    for (const inner of Object.values(value)) {
      const id = this._idIn(inner, depth - 1);
      if (id !== undefined) {
        return id;
      }
    }
    return undefined;
  }

  /**
   * The codes of an error answer: `ErrorResponse.Error.Code` and `.SubCode` of JSON, or `<Code>`
   * of an XML answer.
   */
  private _codesOf(answer: unknown): { subCode?: string; code?: string } {
    const body = this._decoded(answer);
    let value: unknown = body;
    if (typeof body === 'string') {
      const parsed = this._jsonOf(body);
      if (parsed === undefined) {
        const code = this._textOf(/<Code>([^<]+)<\/Code>/.exec(body)?.[1]);
        return code === undefined ? {} : { code };
      }
      value = parsed;
    }
    const response = this._fieldOf(value, 'ErrorResponse') ?? value;
    const error = this._fieldOf(response, 'Error');
    const subCode = this._textOf(this._fieldOf(error, 'SubCode'));
    const code = this._textOf(this._fieldOf(error, 'Code'));
    return {
      ...(subCode === undefined ? {} : { subCode }),
      ...(code === undefined ? {} : { code }),
    };
  }

  /** The bytes of a body the client could not read as text; anything else as it is. */
  private _decoded(body: unknown): unknown {
    return body instanceof Uint8Array ? new TextDecoder().decode(body) : body;
  }

  /** A field of an object; `undefined` for anything else. */
  private _fieldOf(value: unknown, name: string): unknown {
    return typeof value === 'object' && value !== null
      ? (value as Record<string, unknown>)[name]
      : undefined;
  }

  /** A text read as JSON; `undefined` when it is none. */
  private _jsonOf(text: string): unknown {
    try {
      return JSON.parse(text) as unknown;
    } catch {
      return undefined;
    }
  }

  /** A text, trimmed; `undefined` for none or an empty one. */
  private _textOf(value: unknown): string | undefined {
    return typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined;
  }
}
