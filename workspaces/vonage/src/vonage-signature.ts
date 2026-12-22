import { createHash, createHmac } from 'node:crypto';
import { webhookHmac } from '@leyyo/webhook-signature';
import type { SmsVonageSignatureMethod } from './sms-vonage-signature-method.ts';

/** A webhook to verify: its `sig`, its parameters, the secret and the method of the account. */
interface VonageSignatureCheck {
  /** The `sig` of the webhook. */
  readonly given: string;
  /** The parameters of the webhook: of its body, or of its query when it has no body. */
  readonly fields: Readonly<Record<string, string>>;
  /** The parameters of the address of a webhook with a body; empty without one. */
  readonly query: Readonly<Record<string, string>>;
  /** The signature secret of the account. */
  readonly secret: string;
  /** The signature method of the account. */
  readonly method: SmsVonageSignatureMethod;
}

/** The signatures (`sig`) of Vonage's SMS API: of a request to send, of a webhook to verify. */
export interface VonageSignature {
  /**
   * The signature of a set of parameters, lower-case hex: the parameters without `sig`, sorted by
   * name, each as `&name=value` (the leading `&` kept) with every `&` and `=` of a value replaced
   * by `_`, values as they are (not URL-encoded), in UTF-8. `md5hash` is the MD5 of that string
   * with the secret appended; the others are its HMAC keyed with the secret.
   *
   * This is the rule of Vonage's guide ("Manually generate a signature") and of its PHP
   * (`Client/Signature.php`), Python (`Auth.sign_params`) and Java (`RequestSigning`) SDKs, and of
   * `SMS.verifySignature` of the Node SDK. `Auth.createSignatureHash` of the Node SDK differs (it
   * signs the URL-encoded query with every `&` and `=` replaced, the separators too, and no
   * leading `&`); it is not followed. The case of the hex differs too (PHP answers upper case for
   * the HMACs, the others lower case), so every SDK compares without the case.
   * @see https://developer.vonage.com/en/getting-started/concepts/signing-messages
   */
  of(
    fields: Readonly<Record<string, string>>,
    secret: string,
    method: SmsVonageSignatureMethod,
  ): string;
  /**
   * Whether `given` is the signature of the parameters of a webhook, compared in constant time and
   * without the case.
   *
   * Vonage's SDKs differ on two points the guide leaves open, so each reading is accepted (each
   * needs the secret): a parameter with an empty value is signed (PHP, Python, Node) or left out
   * (Java, for a query or a form); the parameters of a body are signed alone (Java) or with those
   * of the query of the address (the guide's Node example).
   */
  matches(check: VonageSignatureCheck): boolean;
}

class VonageSignatureImpl implements VonageSignature {
  of(
    fields: Readonly<Record<string, string>>,
    secret: string,
    method: SmsVonageSignatureMethod,
  ): string {
    const signed = Object.keys(fields)
      .filter((name) => name !== 'sig')
      .sort()
      .map((name) => `&${name}=${(fields[name] ?? '').replace(/[&=]/g, '_')}`)
      .join('');
    return method === 'md5hash'
      ? createHash('md5').update(`${signed}${secret}`, 'utf8').digest('hex')
      : createHmac(method, secret).update(signed, 'utf8').digest('hex');
  }

  matches(check: VonageSignatureCheck): boolean {
    const { given, fields, query, secret, method } = check;
    const sets = [fields, this._withoutEmpty(fields)];
    if (Object.keys(query).length > 0) {
      const merged = { ...query, ...fields };
      sets.push(merged, this._withoutEmpty(merged));
    }
    const lower = given.toLowerCase();
    // Every reading is computed, so the time does not tell which one matched.
    return (
      sets
        .map((set) => webhookHmac.isEqual(this.of(set, secret, method), lower))
        .filter((isMatch) => isMatch).length > 0
    );
  }

  /** The parameters that have a value (not empty, not only spaces). */
  private _withoutEmpty(fields: Readonly<Record<string, string>>): Record<string, string> {
    return Object.fromEntries(Object.entries(fields).filter(([, value]) => value.trim() !== ''));
  }
}

/** The signatures of Vonage's SMS API. */
export const vonageSignature: VonageSignature = new VonageSignatureImpl();
