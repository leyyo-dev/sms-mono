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
