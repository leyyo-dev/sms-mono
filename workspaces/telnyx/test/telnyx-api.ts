import type { TestHttpReply, TestHttpRequest } from '@leyyo/test';

/** The account of the tests: a made-up API key and messaging profile. */
export const KEYS = {
  apiKey: 'KEYvelo_test',
  messagingProfileId: '40017f8e-0000-4000-8000-000000000001',
};

/** The JSON body of a request of the fake. */
export function bodyOf(request: TestHttpRequest): Readonly<Record<string, unknown>> {
  return JSON.parse(request.text) as Record<string, unknown>;
}

/** How the Messaging API answers a new message: 200, `data` with its id, parts and recipient. */
export function sentOf(count: number, parts = 1, status = 'queued'): TestHttpReply {
  return {
    status: 200,
    body: {
      data: {
        record_type: 'message',
        direction: 'outbound',
        id: `40385f64-5717-4562-b3fc-${String(count).padStart(12, '0')}`,
        type: 'SMS',
        parts,
        encoding: 'GSM-7',
        to: [
          { phone_number: '+447700900123', status, carrier: 'Velo Mobile', line_type: 'Wireless' },
        ],
        errors: [],
      },
    },
  };
}

/** Telnyx's error answer: `{ errors: [{ code, title, detail }] }`. */
export function errorOf(status: number, code: string): TestHttpReply {
  return {
    status,
    body: { errors: [{ code, title: `Error ${code} (fake)`, detail: 'fake' }] },
  };
}
