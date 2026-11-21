import { createHash, createHmac } from 'node:crypto';
import type { TestHttpReply, TestHttpRequest } from '@leyyo/test';

/** The access key of the tests' resource, base64 as the portal shows it. */
const ACCESS_KEY = Buffer.from('velo-access-key-of-the-tests').toString('base64');

/** The tenant of the tests. */
export const TENANT_ID = '11111111-2222-3333-4444-555555555555';

/** The connection string of a resource at `url`. */
export function connectionStringOf(url: string): string {
  return `endpoint=${url}/;accesskey=${ACCESS_KEY}`;
}

/**
 * Whether a request carries the HMAC-SHA256 signature of the access key: computed again here, apart
 * from the driver's code, as ACS documents it.
 */
export function isSigned(request: TestHttpRequest): boolean {
  const date = String(request.headers['x-ms-date']);
  const hash = createHash('sha256').update(request.text).digest('base64');
  if (request.headers['x-ms-content-sha256'] !== hash) {
    return false;
  }
  const toSign = `${request.method}\n${request.url}\n${date};${String(request.headers.host)};${hash}`;
  const signature = createHmac('sha256', Buffer.from(ACCESS_KEY, 'base64'))
    .update(toSign)
    .digest('base64');
  return (
    request.headers.authorization ===
    `HMAC-SHA256 SignedHeaders=x-ms-date;host;x-ms-content-sha256&Signature=${signature}`
  );
}

/** How Entra ID answers the client-credentials grant: the token `acs-token-<count>`. */
export function tokenOf(count: number): TestHttpReply {
  return {
    body: { token_type: 'Bearer', expires_in: 3599, access_token: `acs-token-${String(count)}` },
  };
}

/** The recipients of a `POST /sms` request. */
function recipientsOf(request: TestHttpRequest): string[] {
  const body = request.body as { smsRecipients?: { to: string }[] } | undefined;
  return (body?.smsRecipients ?? []).map((r) => r.to);
}

/** How ACS answers `POST /sms`: 202 with a successful result for every recipient. */
export function sentOf(request: TestHttpRequest, count: number): TestHttpReply {
  return answerOf(
    recipientsOf(request).map((to, index) => itemOf(to, `${String(count)}-${String(index)}`)),
  );
}

/** A 202 answer with `value`. */
export function answerOf(value: readonly object[]): TestHttpReply {
  return { status: 202, body: { value } };
}

/** The result of one recipient: successful with an id, or refused with a status and a message. */
export function itemOf(to: string, id: string): object;
export function itemOf(to: string, status: number, errorMessage: string): object;
export function itemOf(to: string, idOrStatus: string | number, errorMessage?: string): object {
  return typeof idOrStatus === 'string'
    ? {
        to,
        messageId: `20261121${idOrStatus}`,
        httpStatusCode: 202,
        repeatabilityResult: 'accepted',
        successful: true,
      }
    : { to, httpStatusCode: idOrStatus, errorMessage, successful: false };
}

/** An error answer of ACS, `{ error: { code, message } }`. */
export function acsErrorOf(status: number, code: string): TestHttpReply {
  return {
    status,
    headers: { 'x-ms-error-code': code },
    body: { error: { code, message: `${code} (fake)` } },
  };
}

/** A validation answer of ACS: `errors` by field. */
export function validationOf(field: string): TestHttpReply {
  return {
    status: 400,
    body: {
      type: 'https://tools.ietf.org/html/rfc9110#section-15.5.1',
      title: 'One or more validation errors occurred.',
      status: 400,
      errors: { [field]: ['Invalid (fake).'] },
    },
  };
}
