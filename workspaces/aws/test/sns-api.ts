import { createSign, generateKeyPairSync, type KeyObject } from 'node:crypto';

/** The topic of the tests' event destination. */
export const TOPIC_ARN = 'arn:aws:sns:eu-west-1:123456789012:velo-sms-events';

/** A DER element: its tag, its length and its content. */
function der(tag: number, ...content: readonly Uint8Array[]): Buffer {
  const body = Buffer.concat(content);
  const length =
    body.length < 0x80
      ? [body.length]
      : body.length < 0x100
        ? [0x81, body.length]
        : [0x82, body.length >> 8, body.length & 0xff];
  return Buffer.concat([Buffer.from([tag, ...length]), body]);
}

/** `sha256WithRSAEncryption` (1.2.840.113549.1.1.11) with its NULL parameter. */
const SHA256_RSA = der(
  0x30,
  Buffer.from([0x06, 0x09, 0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x01, 0x0b]),
  Buffer.from([0x05, 0x00]),
);

/** A name with one common name (2.5.4.3). */
function nameOf(commonName: string): Buffer {
  const attribute = der(
    0x30,
    Buffer.from([0x06, 0x03, 0x55, 0x04, 0x03]),
    der(0x0c, Buffer.from(commonName)),
  );
  return der(0x30, der(0x31, attribute));
}

/** A time as `UTCTime` (`YYMMDDHHMMSSZ`). */
function utcTimeOf(time: Date): Buffer {
  const text = time.toISOString().replace(/[-:T]/g, '').slice(2, 14);
  return der(0x17, Buffer.from(`${text}Z`));
}

/**
 * A self-signed X.509 certificate (PEM) of a key pair, written as DER by hand: Node.js makes key
 * pairs but no certificates, and Amazon SNS serves its signing key as an X.509 certificate, which
 * the driver reads with `X509Certificate`.
 */
function certificateOf(
  publicKey: KeyObject,
  privateKey: KeyObject,
  validity: { readonly from: Date; readonly to: Date },
): string {
  const name = nameOf('sns.velo.example');
  const tbs = der(
    0x30,
    // Version 3, then the serial number.
    der(0xa0, Buffer.from([0x02, 0x01, 0x02])),
    Buffer.from([0x02, 0x01, 0x01]),
    SHA256_RSA,
    name,
    der(0x30, utcTimeOf(validity.from), utcTimeOf(validity.to)),
    name,
    publicKey.export({ type: 'spki', format: 'der' }),
  );
  const signature = createSign('RSA-SHA256').update(tbs).sign(privateKey);
  const certificate = der(0x30, tbs, SHA256_RSA, der(0x03, Buffer.from([0x00]), signature));
  const lines = certificate.toString('base64').match(/.{1,64}/g) ?? [];
  return `-----BEGIN CERTIFICATE-----\n${lines.join('\n')}\n-----END CERTIFICATE-----\n`;
}

/** A signing key of the fake Amazon SNS, with its certificate. */
export interface SnsSigner {
  /** The certificate (PEM), as `SigningCertURL` serves it. */
  readonly certificate: string;
  /**
   * A message with its `SignatureVersion`, `Signature` and `SigningCertURL`: signed here, apart
   * from the driver's code, as Amazon SNS documents it.
   */
  sign(
    message: Readonly<Record<string, string>>,
    signingCertUrl: string,
    version?: '1' | '2',
  ): Record<string, string>;
}

/** The fields of the string to sign, in their order. */
const SIGNED = [
  'Message',
  'MessageId',
  'Subject',
  'SubscribeURL',
  'Timestamp',
  'Token',
  'TopicArn',
  'Type',
];

/** A new key pair and its certificate, valid now unless `validity` says otherwise. */
export function snsSignerOf(validity?: { readonly from: Date; readonly to: Date }): SnsSigner {
  const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const day = 86_400_000;
  const certificate = certificateOf(
    publicKey,
    privateKey,
    validity ?? { from: new Date(Date.now() - day), to: new Date(Date.now() + day) },
  );
  return {
    certificate,
    sign: (message, signingCertUrl, version = '2') => {
      const signed = SIGNED.filter((name) => message[name] !== undefined)
        .map((name) => `${name}\n${String(message[name])}\n`)
        .join('');
      const signature = createSign(version === '1' ? 'RSA-SHA1' : 'RSA-SHA256')
        .update(signed, 'utf8')
        .sign(privateKey, 'base64');
      return {
        ...message,
        SignatureVersion: version,
        Signature: signature,
        SigningCertURL: signingCertUrl,
      };
    },
  };
}

/** A `Notification` of the topic with `event` as its `Message`, unsigned. */
export function notificationOf(event: object | string, id = 'n-1'): Record<string, string> {
  return {
    Type: 'Notification',
    MessageId: id,
    TopicArn: TOPIC_ARN,
    Message: typeof event === 'string' ? event : JSON.stringify(event),
    Timestamp: '2026-12-19T10:00:00.000Z',
    UnsubscribeURL: 'https://sns.eu-west-1.amazonaws.com/?Action=Unsubscribe&SubscriptionArn=x',
  };
}

/** An event of End User Messaging SMS, as its example event data shows it. */
export function eventOf(extra: Readonly<Record<string, unknown>> = {}): Record<string, unknown> {
  return {
    eventType: 'TEXT_DELIVERED',
    eventVersion: '1.0',
    eventTimestamp: 1_797_674_400_000,
    isFinal: true,
    originationPhoneNumber: '+12025550100',
    destinationPhoneNumber: '+12025550101',
    isInternationalSend: false,
    messageId: 'velo-aws-1',
    messageRequestTimestamp: 1_797_674_399_000,
    messageEncoding: 'GSM',
    messageType: 'TRANSACTIONAL',
    messageStatus: 'DELIVERED',
    messageStatusDescription: 'Message has been accepted by phone',
    context: { reference: 'order-1' },
    totalMessageParts: 1,
    totalMessagePrice: 0.00581,
    totalCarrierFee: 0.0,
    ...extra,
  };
}
