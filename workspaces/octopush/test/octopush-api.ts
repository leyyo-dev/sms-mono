import type { TestHttpReply, TestHttpRequest } from '@leyyo/test';

/** The account of the tests: a made-up API login and key. */
export const KEYS = {
  login: 'ops@velo.example',
  apiKey: 'velo-api-key',
};

/** The JSON body of a request of the fake. */
export function bodyOf(request: TestHttpRequest | undefined): Record<string, unknown> {
  return JSON.parse(request?.text ?? '{}') as Record<string, unknown>;
}

/**
 * How Octopush answers a new campaign: its ticket, the contacts of the request and the SMS it
 * needs (`parts` per contact).
 */
export function sentOf(request: TestHttpRequest, count: number, parts = 1): TestHttpReply {
  const recipients = bodyOf(request)['recipients'];
  const contacts = Array.isArray(recipients) ? recipients.length : 0;
  const ticket = `sms_5f3fbce6126${String(count).padStart(2, '0')}`;
  return {
    status: 200,
    body: {
      sms_ticket: ticket,
      ticket_number: ticket,
      number_of_contacts: contacts,
      total_cost: 0.05 * contacts * parts,
      number_of_sms_needed: contacts * parts,
      residual_credit: 50.75,
      message: '******',
    },
  };
}

/** Octopush's error answer: `{ code, message }`, with a `400` unless `status` is given. */
export function errorOf(code: number, status = 400): TestHttpReply {
  return { status, body: { code, message: `Error ${String(code)} (fake)` } };
}

/** The answer of `GET /v1/public/wallet/check-balance`. */
export function balanceOf(): TestHttpReply {
  return {
    status: 200,
    body: {
      amount: 204,
      unit: 'sms_premium',
      wallet_packs: [
        {
          wallet_pack_id: 'bacf3d83-1524-13eb-a5e2-0242af120002',
          credit: 12.54,
          expiration_date: '2030-10-23T13:41:46+02:00',
        },
      ],
    },
  };
}
