import { createHmac } from 'node:crypto';
import type { TestHttpReply, TestHttpRequest } from '@leyyo/test';

/** The made-up key bytes of the signing secrets of the tests, as base64. */
const secretOf = (text: string): string => `whsec_${Buffer.from(text).toString('base64')}`;

/** The account of the tests: a made-up workspace key and signing secrets. */
export const KEYS = {
  apiKey: 'bk_eu1_velo0000000000000000',
  webhookSecret: secretOf('velo-webhook-secret-000000000001'),
  callbackSecret: secretOf('velo-callback-secret-00000000002'),
};

/** The JSON body of a request of the fake. */
export function bodyOf(request: TestHttpRequest): Readonly<Record<string, unknown>> {
  return JSON.parse(request.text) as Record<string, unknown>;
}

/**
 * How Bird answers an accepted message (`202`): its `id`, `status`, the numbers and the segment
 * breakdown; the `count`-th message of the fake.
 */
export function sentOf(
  request: TestHttpRequest,
  count: number,
  status = 'accepted',
  extra: Record<string, unknown> = {},
): TestHttpReply {
  const body = bodyOf(request);
  return {
    status: 202,
    body: {
      id: `sms_01krdgeqcxet5s7t44vh${String(count).padStart(6, '0')}`,
      direction: 'outbound',
      content_type: 'sms',
      status,
      from: body['from'] ?? '+12025550100',
      to: body['to'],
      text: body['text'] ?? 'Your bike waits at the branch.',
      category: body['category'] ?? 'transactional',
      segments: { count: 2, encoding: 'GSM_7BIT', characters: 210 },
      requested_language: null,
      resolved_language: null,
      template_id: null,
      template_version_id: null,
      template_content_hash: null,
      created_at: '2026-12-19T10:00:00Z',
      ...extra,
    },
  };
}

/** Bird's error envelope: `{ error: { type, code, name, message, doc_url, request_id } }`. */
export function errorOf(status: number, type: string, code: string, name = 'Fake'): TestHttpReply {
  return {
    status,
    body: {
      error: {
        type,
        code,
        name,
        message: 'A fake error.',
        doc_url: `https://bird.com/docs/api/errors/${code}`,
        request_id: 'req_01krdgeqcxet5s7t44vh8rt9mg',
      },
    },
  };
}

/** An event as Bird posts it, with the three Standard Webhooks headers signed by `secret`. */
export function eventOf(
  type: string,
  data: Record<string, unknown>,
  secret: string = KEYS.webhookSecret,
  timestampS: number = Math.floor(Date.now() / 1000),
): { url: string; headers: Record<string, string>; body: string } {
  const body = JSON.stringify({ type, timestamp: '2026-12-19T10:00:05Z', data });
  const id = 'msg_01krdgeqcxet5s7t44vh8rt9mg';
  const key = Buffer.from(secret.slice('whsec_'.length), 'base64');
  const signature = createHmac('sha256', key)
    .update(`${id}.${String(timestampS)}.${body}`)
    .digest('base64');
  return {
    url: 'https://velo.example/sms/bird',
    headers: {
      'webhook-id': id,
      'webhook-timestamp': String(timestampS),
      'webhook-signature': `v1,${signature}`,
    },
    body,
  };
}
