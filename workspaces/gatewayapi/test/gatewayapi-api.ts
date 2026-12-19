import { createHmac } from 'node:crypto';
import type { TestHttpReply, TestHttpRequest } from '@leyyo/test';

/** The account of the tests: a made-up API token and webhook secret. */
export const KEYS = {
  token: 'gw-test-token-0001',
  reportSecret: 'gw-test-webhook-secret',
};

/** The messages of a request of the fake. */
export function messagesOf(request: TestHttpRequest | undefined): Record<string, unknown>[] {
  const body = request?.body as { messages?: Record<string, unknown>[] } | undefined;
  return body?.messages ?? [];
}

/**
 * How GatewayAPI answers `POST /mobile/multi`: `202` with a `msg_id` (a ULID-like id) for every
 * message, its recipient and reference.
 */
export function sentOf(request: TestHttpRequest): TestHttpReply {
  const responses = messagesOf(request).map((m, i) => ({
    msg_id: `01JNN696A9E0WS89FPYGT15N${String(i).padStart(2, '0')}`,
    recipient: m['recipient'],
    reference: m['reference'] ?? null,
  }));
  return { status: 202, body: { responses } };
}

/** A validation error (`422`) of a field of the first message (`recipient`, `sender`). */
export function invalidOf(field: string): TestHttpReply {
  return {
    status: 422,
    body: {
      detail: [
        { loc: ['body', 'messages', 0, field], msg: 'Input should be valid', type: 'value_error' },
      ],
    },
  };
}

/** An error answer in the legacy form, by its code (`0x0216`). */
export function codeOf(status: number, code: string): TestHttpReply {
  return { status, body: { code, message: `Error ${code} (fake)` } };
}

/** A status event of the Mobile Messaging API. */
export function statusEventOf(
  msgId: string,
  status: string,
  error: { hex_code: string; details: string } | null = null,
  type = 'message.status.sms',
): Record<string, unknown> {
  return {
    event_id: '09c829a2-a77b-422d-8562-2f88e784dfb5',
    timestamp: '2026-12-18T10:00:01.003029+00:00',
    event_type: type,
    event: {
      msg_id: msgId,
      recipient: 447700900123,
      reference: 'R-1001',
      status,
      status_at: '2026-12-18T10:00:00.500000+00:00',
      error,
    },
  };
}

/** A webhook event as GatewayAPI posts it: the body and `Signature: v1=<hex HMAC-SHA256>`. */
export function signedReport(
  event: Record<string, unknown>,
  key = KEYS.reportSecret,
): { headers: Record<string, string>; body: string } {
  const body = JSON.stringify(event);
  const signature = createHmac('sha256', key).update(body).digest('hex');
  return { headers: { 'Content-Type': 'application/json', Signature: `v1=${signature}` }, body };
}
