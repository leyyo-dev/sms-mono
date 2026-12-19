import { createHash, createHmac, randomUUID } from 'node:crypto';
import type { TestHttpReply, TestHttpRequest } from '@leyyo/test';

/** The account of the tests: a made-up API key and signing key. */
export const KEYS = {
  apiKey: 'velo-api-key',
  signingKey: 'velo-signing-key',
};

/** The form of a request of the fake, as an object (each field once). */
export function formOf(request: TestHttpRequest | undefined): Record<string, string> {
  return Object.fromEntries(new URLSearchParams(request?.text ?? ''));
}

/** What the fake's answer to a send holds besides its messages. */
export interface FakeSent {
  /** `errors[i]` gives the i-th message an `error` (and `success: false`). */
  readonly errors?: readonly (string | null)[];
  /** The parts of every message; 1 when missing. */
  readonly parts?: number;
}

/**
 * How seven.io answers a send with `Accept: application/json`: `success` (`100`, or `101` when a
 * message failed) and a message per recipient of the request's `to`, with its id and `parts`,
 * shaped by `sent`.
 */
export function sentOf(
  request: TestHttpRequest,
  count: number,
  { errors = [], parts = 1 }: FakeSent = {},
): TestHttpReply {
  const form = formOf(request);
  const numbers = (form['to'] ?? '').split(',').filter((n) => n !== '');
  const messages = numbers.map((number, i) => {
    const error = errors[i] ?? null;
    return {
      id: error === null ? `77${String(count).padStart(3, '0')}${String(i)}9318510` : null,
      sender: form['from'] ?? 'seven.io',
      recipient: number.replace(/^\+/, ''),
      text: form['text'] ?? '',
      encoding: 'gsm',
      label: null,
      parts,
      udh: null,
      is_binary: false,
      price: error === null ? 0.075 * parts : 0,
      success: error === null,
      error,
      error_text: error === null ? null : `Error ${error} (fake)`,
    };
  });
  return {
    status: 200,
    body: {
      success: messages.some((m) => !m.success) ? '101' : '100',
      total_price: messages.reduce((sum, m) => sum + m.price, 0),
      balance: 593.994,
      debug: 'false',
      sms_type: 'direct',
      messages,
    },
  };
}

/** seven.io's answer of a return code alone (`900`), as text, with a `200` unless `status` is given. */
export function codeOf(code: string, status = 200): TestHttpReply {
  return { status, body: code };
}

/** seven.io's JSON answer of a return code (`{ success: '500' }`) without messages. */
export function jsonCodeOf(code: string, status = 200): TestHttpReply {
  return { status, body: { success: code, messages: [] } };
}

/** The answer of `GET /api/balance`: the balance as a number. */
export function balanceOf(): TestHttpReply {
  return { status: 200, body: '290.67' };
}

/** The headers of a webhook as seven.io signs it. */
export interface SignedReport {
  /** The headers of the request. */
  readonly headers: Record<string, string>;
  /** The raw body. */
  readonly body: string;
}

/**
 * A webhook as seven.io sends it to `url`: the JSON body and its signature headers, signed with
 * `key` at `timestampS` with `nonce` (seven.io's scheme: timestamp, nonce, method, address and the
 * MD5 of the body, joined by new lines).
 */
export function signedReport(
  url: string,
  payload: unknown,
  {
    key = KEYS.signingKey,
    nonce = randomUUID().replace(/-/g, ''),
    timestampS = Math.floor(Date.now() / 1000),
    accountId,
  }: { key?: string; nonce?: string; timestampS?: number; accountId?: string } = {},
): SignedReport {
  const body = JSON.stringify(payload);
  const lines = [
    String(timestampS),
    nonce,
    'POST',
    url,
    createHash('md5').update(body).digest('hex'),
    ...(accountId === undefined ? [] : [accountId]),
  ];
  const signature = createHmac('sha256', key).update(lines.join('\n')).digest('hex');
  return {
    headers: {
      'Content-Type': 'application/json',
      'X-Signature': signature,
      'X-Timestamp': String(timestampS),
      'X-Nonce': nonce,
      ...(accountId === undefined ? {} : { 'X-Account-Id': accountId }),
    },
    body,
  };
}

/** A `dlr` webhook of one message. */
export function dlrOf(msgId: string, status: string, foreignId: string | null = null): unknown {
  return {
    webhook_event: 'dlr',
    webhook_timestamp: '2026-12-18T10:00:00+01:00',
    data: { msg_id: msgId, status, timestamp: '1766052000.5', foreign_id: foreignId },
  };
}
