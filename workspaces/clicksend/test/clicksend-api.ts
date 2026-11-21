import type { TestHttpReply, TestHttpRequest } from '@leyyo/test';

/** The account of the tests: a made-up API username and key. */
export const KEYS = {
  username: 'velo-user',
  apiKey: 'velo-key',
};

/** The messages of a request of the fake. */
export function messagesOf(request: TestHttpRequest): readonly Record<string, unknown>[] {
  const body = request.body as { messages?: Record<string, unknown>[] } | undefined;
  return body?.messages ?? [];
}

/**
 * How ClickSend answers a send: `200`, `SUCCESS`, one message per request message with
 * `statuses[i]` as its status (`SUCCESS` by default), an id and its parts.
 */
export function sentOf(
  request: TestHttpRequest,
  statuses: readonly string[] = [],
  parts = 1,
): TestHttpReply {
  const messages = messagesOf(request).map((m, i) => ({
    direction: 'out',
    to: m['to'],
    body: m['body'],
    from: m['from'] ?? '+61411111112',
    schedule: m['schedule'] ?? 1_763_700_000,
    message_id: `1ABC3200-C38C-6308-BE4B-${String(i).padStart(12, '0')}`,
    message_parts: parts,
    message_price: '0.0792',
    custom_string: m['custom_string'] ?? '',
    status: statuses[i] ?? 'SUCCESS',
  }));
  return {
    status: 200,
    body: {
      http_code: 200,
      response_code: 'SUCCESS',
      response_msg: 'Messages queued for delivery.',
      data: { total_count: messages.length, queued_count: messages.length, messages },
    },
  };
}

/** ClickSend's error answer: the envelope with `response_code` and no data. */
export function errorOf(status: number, code: string): TestHttpReply {
  return {
    status,
    body: { http_code: status, response_code: code, response_msg: `${code} (fake)`, data: null },
  };
}
