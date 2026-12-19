import type { TestHttpReply, TestHttpRequest } from '@leyyo/test';

/** The account of the tests: a made-up API token. */
export const KEYS = {
  apiToken: 'velo-bsng-test-token',
};

/** The JSON body of a request of the fake. */
export function bodyOf(request: TestHttpRequest): Readonly<Record<string, unknown>> {
  return JSON.parse(request.text) as Record<string, unknown>;
}

/**
 * How `POST /api/v2/sms` answers a send: 200, `status: "success"`, `BSNG-0000` and `data` with
 * the `message_id` (a UUID) and the pages; `extra` adds to `data` (`skipped_recipients`).
 */
export function sentOf(count: number, extra: Record<string, unknown> = {}): TestHttpReply {
  return {
    status: 200,
    body: {
      status: 'success',
      code: 'BSNG-0000',
      message: 'Message sent successfully',
      data: {
        message_id: `7f0c2a5e-1b4d-4c8e-9a3f-${String(count).padStart(12, '0')}`,
        cost: 5.0,
        currency: 'NGN',
        recipients_count: 1,
        gateway_used: 'direct-refund',
        unicode: false,
        page_count: 1,
        ...extra,
      },
    },
  };
}

/** How `GET /api/v2/balance` answers. */
export function balanceOf(): TestHttpReply {
  return {
    status: 200,
    body: {
      status: 'success',
      code: 'BSNG-0000',
      balance: {
        total_balance: '1500.00',
        universal_wallet: '1000.00',
        sms_wallet: '500.00',
        sms_bonus: '0.00',
      },
    },
  };
}

/** BulkSMSNigeria's error answer: `{ status: "error", code, error: { message, code, description } }`. */
export function errorOf(status: number, code: string, description = 'Error'): TestHttpReply {
  return {
    status,
    body: { status: 'error', code, error: { message: description, code, description } },
  };
}
