import { createVerify, X509Certificate, type KeyObject } from 'node:crypto';
import {
  HttpClient,
  HttpClientCanceledError,
  HttpClientNetworkError,
  HttpClientTimeoutError,
} from '@leyyo/http';
import type { SmsReportSignatureError } from '@leyyo/sms';

/** A message of Amazon SNS as its JSON gave it. */
export type SnsMessage = Readonly<Record<string, unknown>>;

/** The message types Amazon SNS posts to an HTTP/S endpoint. */
export type SnsMessageType =
  'Notification' | 'SubscriptionConfirmation' | 'UnsubscribeConfirmation';

/**
 * The fields of the string to sign by message type, in their order (byte order of the names);
 * `Subject` only when the message has one.
 */
const SIGNED: Readonly<Record<SnsMessageType, readonly string[]>> = {
  Notification: ['Message', 'MessageId', 'Subject', 'Timestamp', 'TopicArn', 'Type'],
  SubscriptionConfirmation: [
    'Message',
    'MessageId',
    'SubscribeURL',
    'Timestamp',
    'Token',
    'TopicArn',
    'Type',
  ],
  UnsubscribeConfirmation: [
    'Message',
    'MessageId',
    'SubscribeURL',
    'Timestamp',
    'Token',
    'TopicArn',
    'Type',
  ],
};

/** The algorithm of a `SignatureVersion`: `1` SHA1withRSA, `2` SHA256withRSA. */
const ALGORITHMS: Readonly<Record<string, string>> = { '1': 'RSA-SHA1', '2': 'RSA-SHA256' };

/** The longest certificate read, as the validator of AWS. */
const MAX_CERTIFICATE_BYTES = 64 * 1024;

/** How long a call to Amazon SNS (the certificate, the confirmation) may take. */
const SNS_TIMEOUT_MS = 10_000;

/** The most certificates kept; Amazon SNS signs a region's messages with one at a time. */
const MAX_CERTIFICATES = 8;

/** The public key of a signing certificate and the time it is valid in. */
interface SigningKey {
  readonly key: KeyObject;
  readonly notBeforeMs: number;
  readonly notAfterMs: number;
}

/**
 * Verifies the signature of a message of Amazon SNS and confirms a subscription, as "Verifying
 * the signatures of Amazon SNS messages" says. The certificate of `SigningCertURL` is fetched
 * once per address and kept; an address is called only when `isSnsUrl` takes it.
 * @see https://docs.aws.amazon.com/sns/latest/dg/sns-verify-signature-of-message-verify-message-signature.html
 */
export class SnsVerifier {
  /** The keys by the address of their certificate; a failed fetch is not kept. */
  private readonly _keys = new Map<string, Promise<SigningKey>>();

  /**
   * `refuse` makes the error of a message that cannot be verified; `isSnsUrl` says whether an
   * address (of a certificate, of a confirmation) is one of Amazon SNS.
   */
  constructor(
    private readonly _refuse: (reason: string) => SmsReportSignatureError,
    private readonly _isSnsUrl: (url: URL) => boolean,
  ) {}

  /**
   * The type of a message whose signature holds.
   * @throws {SmsReportSignatureError} (the error of `refuse`) for a message of another type,
   * without a signed field, with a certificate off Amazon SNS or out of its validity, or with a
   * signature that does not match.
   */
  async verify(message: SnsMessage): Promise<SnsMessageType> {
    const type = message['Type'];
    if (typeof type !== 'string' || !Object.hasOwn(SIGNED, type)) {
      throw this._refuse('a message that is no Amazon SNS notification or confirmation');
    }
    const signed = this._signedOf(message, type as SnsMessageType);
    const algorithm = ALGORITHMS[String(message['SignatureVersion'])];
    const signature = message['Signature'];
    if (algorithm === undefined || typeof signature !== 'string') {
      throw this._refuse('no Signature of SignatureVersion 1 or 2');
    }
    const signing = await this._keyOf(message['SigningCertURL']);
    const now = Date.now();
    if (now < signing.notBeforeMs || now > signing.notAfterMs) {
      throw this._refuse('the signing certificate is out of its validity');
    }
    if (
      !/^[A-Za-z0-9+/]+={0,2}$/.test(signature) ||
      !createVerify(algorithm).update(signed, 'utf8').verify(signing.key, signature, 'base64')
    ) {
      throw this._refuse('the Signature does not match');
    }
    return type as SnsMessageType;
  }

  /**
   * Confirms a subscription: a `GET` of the `SubscribeURL` of a verified
   * `SubscriptionConfirmation`.
   * @throws {SmsReportSignatureError} for an address off Amazon SNS; the error of the client
   * when Amazon SNS cannot be reached or refuses the confirmation.
   */
  async confirm(subscribeUrl: unknown): Promise<void> {
    const url = this._urlOf(subscribeUrl);
    if (url === undefined) {
      throw this._refuse('a SubscribeURL that is not https on an Amazon SNS host');
    }
    const query: Record<string, string[]> = {};
    for (const [key, value] of url.searchParams) {
      (query[key] ??= []).push(value);
    }
    await this._clientOf(url).get(url.pathname, { query, retry: false });
  }

  /**
   * The string to sign: `{name}\n{value}\n` for every signed field of the type, in their order.
   * A value with a line break (but `Message` and `Subject`, which may have them) is refused, as
   * the validator of AWS does: it could stand for two fields.
   */
  private _signedOf(message: SnsMessage, type: SnsMessageType): string {
    let signed = '';
    for (const name of SIGNED[type]) {
      const value = message[name];
      if (name === 'Subject' && (value === undefined || value === null)) {
        continue;
      }
      if (typeof value !== 'string') {
        throw this._refuse(`a message without ${name}`);
      }
      if (name !== 'Message' && name !== 'Subject' && /[\r\n]/.test(value)) {
        throw this._refuse(`a line break in ${name}`);
      }
      signed += `${name}\n${value}\n`;
    }
    return signed;
  }

  /** An address when it is `https`, without credentials, and one of Amazon SNS. */
  private _urlOf(value: unknown): URL | undefined {
    if (typeof value !== 'string' || !URL.canParse(value)) {
      return undefined;
    }
    const url = new URL(value);
    return url.username === '' && url.password === '' && url.hash === '' && this._isSnsUrl(url)
      ? url
      : undefined;
  }

  /** The key of the certificate at `SigningCertURL`, fetched once per address. */
  private _keyOf(signingCertUrl: unknown): Promise<SigningKey> {
    const url = this._urlOf(signingCertUrl);
    if (url?.search !== '' || !url.pathname.endsWith('.pem')) {
      throw this._refuse('a SigningCertURL that is no .pem on an Amazon SNS host over https');
    }
    const kept = this._keys.get(url.href);
    if (kept !== undefined) {
      return kept;
    }
    const fetched = this._fetch(url);
    if (this._keys.size >= MAX_CERTIFICATES) {
      // The oldest one goes: a map keeps the order its keys came in.
      for (const oldest of this._keys.keys()) {
        this._keys.delete(oldest);
        break;
      }
    }
    this._keys.set(url.href, fetched);
    fetched.catch(() => {
      // The next message tries again.
      if (this._keys.get(url.href) === fetched) {
        this._keys.delete(url.href);
      }
    });
    return fetched;
  }

  /**
   * Fetches the X.509 certificate (PEM) and takes its public key.
   * @throws {SmsReportSignatureError} for an answer that is no certificate; the error of the
   * client when Amazon SNS cannot be reached (the message is not forged then: its sender tries
   * again).
   */
  private async _fetch(url: URL): Promise<SigningKey> {
    let body: unknown;
    try {
      ({ body } = await this._clientOf(url).get(url.pathname, {
        retry: false,
        maxResponseBytes: MAX_CERTIFICATE_BYTES,
      }));
    } catch (e) {
      if (
        e instanceof HttpClientNetworkError ||
        e instanceof HttpClientTimeoutError ||
        e instanceof HttpClientCanceledError
      ) {
        throw e;
      }
      throw this._refuse('the signing certificate could not be read');
    }
    try {
      const pem = typeof body === 'string' ? body : Buffer.from(body as Uint8Array);
      const certificate = new X509Certificate(pem);
      return {
        key: certificate.publicKey,
        notBeforeMs: certificate.validFromDate.getTime(),
        notAfterMs: certificate.validToDate.getTime(),
      };
    } catch {
      throw this._refuse('the signing certificate is no X.509 certificate');
    }
  }

  /** A client for the host of an address of Amazon SNS: one attempt, nothing of the context. */
  private _clientOf(url: URL): HttpClient {
    return new HttpClient({
      name: 'aws-sns',
      baseUrl: url.origin,
      // A third party: no correlation id, no baggage.
      shouldSendCorrelationId: false,
      shouldPropagate: false,
      timeoutMs: SNS_TIMEOUT_MS,
    });
  }
}
