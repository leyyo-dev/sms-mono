import { createHmac } from 'node:crypto';
import type { TestHttpReply } from '@leyyo/test';

/** The account of the tests: a made-up service plan and API token. */
export const KEYS = {
  servicePlanId: 'velo-plan',
  apiToken: 'velo-token',
};

/** The access key of the tests: a made-up project, key id and key secret. */
export const ACCESS_KEY = {
  projectId: 'velo-project',
  keyId: 'velo-key',
  keySecret: 'velo-secret',
};

/** How Sinch answers a new text batch: `201` with the batch and its id. */
export function sentOf(count: number, to: readonly string[] = []): TestHttpReply {
  return {
    status: 201,
    body: {
      id: `01FC66621XXXXX${String(count).padStart(6, '0')}`,
      to,
      type: 'mt_text',
      canceled: false,
      created_at: '2026-11-21T10:00:00.000Z',
    },
  };
}

/** Sinch's error answer: `{ code, text }`, or no body when `code` is missing. */
export function errorOf(status: number, code?: string): TestHttpReply {
  return code === undefined ? { status } : { status, body: { code, text: `Error ${code} (fake)` } };
}

/** How Sinch's token endpoint answers the client-credentials grant. */
export function tokenOf(token: string): TestHttpReply {
  return {
    status: 200,
    body: { access_token: token, expires_in: 3599, scope: '', token_type: 'bearer' },
  };
}

/** The Conversation API app of the tests: a made-up app id and webhook secret. */
export const CONVERSATION = {
  api: 'conversation' as const,
  appId: '01VELOAPP00000000000000000',
  webhookSecret: 'velo-webhook-secret',
};

/** How the Conversation API answers `messages:send`: the message id and when it was accepted. */
export function messageOf(count: number): TestHttpReply {
  return {
    status: 200,
    body: {
      message_id: `01VELOMSG${String(count).padStart(17, '0')}`,
      accepted_time: '2026-12-19T10:00:00.000Z',
    },
  };
}

/** The Conversation API's error answer: `{ error: { code, message, status, details } }`. */
export function conversationErrorOf(code: number, status: string, message = 'fake'): TestHttpReply {
  return { status: code, body: { error: { code, message, status, details: [] } } };
}

/**
 * A callback as the Conversation API posts it: the base64 HMAC-SHA256 of
 * `{raw body}.{nonce}.{timestamp}` keyed with `secret`, in the four signature headers.
 */
export function callbackOf(
  payload: unknown,
  secret: string = CONVERSATION.webhookSecret,
): { url: string; headers: Record<string, string>; body: string } {
  const body = JSON.stringify(payload);
  const nonce = '01VELONONCE000000000000000';
  const timestamp = '1797674405';
  return {
    url: 'https://velo.example/sms/sinch',
    headers: {
      'x-sinch-webhook-signature': createHmac('sha256', secret)
        .update(`${body}.${nonce}.${timestamp}`)
        .digest('base64'),
      'x-sinch-webhook-signature-nonce': nonce,
      'x-sinch-webhook-signature-timestamp': timestamp,
      'x-sinch-webhook-signature-algorithm': 'HmacSHA256',
    },
    body,
  };
}
