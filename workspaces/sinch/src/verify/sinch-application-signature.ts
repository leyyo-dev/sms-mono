import { createHash, createHmac } from 'node:crypto';

/** A request to sign, as it goes out. */
interface SinchSignedRequest {
  /** The application key. */
  readonly key: string;
  /** The application secret, base64. */
  readonly secret: string;
  /** The HTTP verb. */
  readonly method: string;
  /** The path of the resource (`/verification/v1/verifications`). */
  readonly path: string;
  /** The `Content-Type` header as sent. */
  readonly contentType: string;
  /** The body as sent; none or empty for a request without one. */
  readonly body?: Uint8Array | undefined;
  /** The `x-timestamp` header as sent: ISO 8601, UTC. */
  readonly timestamp: string;
}

/** Signs the requests of an application of Sinch (the Verification API). */
export interface SinchApplicationSignature {
  /** Whether `secret` is base64, as the signature needs it. */
  isSecret(secret: string): boolean;
  /** The value of the `Authorization` header: `Application {key}:{signature}`. */
  authorizationOf(request: SinchSignedRequest): string;
}

const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;

/**
 * Sinch's application signed request: the base64 HMAC-SHA256, keyed with the base64-decoded
 * secret, of the verb, the base64 MD5 of the body (empty without one), the content type, the
 * `x-timestamp` header and the path, one per line.
 * @see https://developers.sinch.com/docs/verification/api-reference/authentication/application-signed-request.md
 */
class SinchApplicationSignatureImpl implements SinchApplicationSignature {
  isSecret(secret: string): boolean {
    return secret.length % 4 === 0 && BASE64.test(secret);
  }

  authorizationOf(request: SinchSignedRequest): string {
    const { body } = request;
    const md5 =
      body === undefined || body.length === 0
        ? ''
        : createHash('md5').update(body).digest('base64');
    const toSign = [
      request.method.toUpperCase(),
      md5,
      request.contentType,
      `x-timestamp:${request.timestamp}`,
      request.path,
    ].join('\n');
    const signature = createHmac('sha256', Buffer.from(request.secret, 'base64'))
      .update(toSign, 'utf8')
      .digest('base64');
    return `Application ${request.key}:${signature}`;
  }
}

/** Signs the requests of an application of Sinch (the Verification API). */
export const sinchApplicationSignature: SinchApplicationSignature =
  new SinchApplicationSignatureImpl();
