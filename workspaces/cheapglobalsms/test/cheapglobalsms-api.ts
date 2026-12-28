import { createServer } from 'node:net';
import type { TestHttpReply, TestHttpRequest } from '@leyyo/test';

/** The account of the tests: a made-up sub-account and its password. */
export const KEYS = { subAccount: '001_velo', password: 'velo-pass-4A7F' };

/** The id of the batches the fake takes. */
export const BATCH_ID = '1_1_1437039374';

/** The fields of a request of the fake. */
export function fieldsOf(request: TestHttpRequest | undefined): Record<string, string> {
  return Object.fromEntries(new URLSearchParams(request?.text ?? ''));
}

/** An answer of a send that took `numbers`. */
export function sentOf(numbers: readonly string[], pages: unknown = 1): TestHttpReply {
  const entry = { initial_units: 2, pages, pending_review: 0 };
  return {
    status: 200,
    body: {
      batch_id: BATCH_ID,
      total: String(numbers.length),
      // PHP writes an empty object as a list.
      summary: numbers.length === 0 ? [] : Object.fromEntries(numbers.map((n) => [n, entry])),
    },
  };
}

/** How CheapGlobalSMS answers a request when nothing is wrong. */
export function answerOf(request: TestHttpRequest): TestHttpReply {
  const fields = fieldsOf(request);
  if (request.path !== '/api_v1/') {
    return { status: 404 };
  }
  return fields['action'] === 'account_info'
    ? { status: 200, body: { balance: '149.5' } }
    : sentOf([fields['recipients'] ?? '']);
}

/** An error answer: `{ error, error_code }`, in a `200` unless a status is given. */
export function errorOf(code: string | number, error = 'fake', status = 200): TestHttpReply {
  return { status, body: { error, error_code: code } };
}

/** The address of a port nothing listens on: one the system gave, closed again. */
export async function closedUrl(): Promise<string> {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  await new Promise((resolve) => server.close(resolve));
  return `http://127.0.0.1:${String(typeof address === 'object' ? address?.port : 0)}`;
}
