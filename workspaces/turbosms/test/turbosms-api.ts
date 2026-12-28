import type { TestHttpReply, TestHttpRequest } from '@leyyo/test';

/** The account of the tests: a made-up authentication key. */
export const KEYS = { token: 'velo-auth-token' };

/** One entry of `response_result` of a send. */
export interface FakeRecipient {
  readonly phone: string;
  readonly response_code: number;
  readonly message_id: string | null;
  readonly response_status: string;
}

/** The JSON body of a request of the fake. */
export function bodyOf(request: TestHttpRequest | undefined): Record<string, unknown> {
  return JSON.parse(request?.text ?? '{}') as Record<string, unknown>;
}

/** An answer of TurboSMS: the envelope, always with HTTP 200 unless `status` is given. */
export function answerOf(code: number, result: unknown = null, status = 200): TestHttpReply {
  return {
    status,
    body: { response_code: code, response_status: `CODE_${String(code)}`, response_result: result },
  };
}

/** A recipient TurboSMS took, with its message id. */
export function takenOf(phone: string, id = `f83f8868-5e46-c6cf-e4fb-${phone}`): FakeRecipient {
  return { phone, response_code: 0, message_id: id, response_status: 'OK' };
}

/** A recipient TurboSMS refused with `code`. */
export function refusedOf(phone: string, code: number): FakeRecipient {
  return { phone, response_code: code, message_id: null, response_status: `CODE_${String(code)}` };
}

/** How TurboSMS answers a message it takes for every recipient, of the list or of the variables. */
export function sentOf(request: TestHttpRequest): TestHttpReply {
  const { recipients, sms } = bodyOf(request) as {
    recipients?: string[];
    sms?: { recipients_vars?: object };
  };
  const phones = recipients ?? Object.keys(sms?.recipients_vars ?? {});
  return answerOf(
    800,
    phones.map((p) => takenOf(p)),
  );
}

/** The answer of `/user/balance.json`. */
export function balanceOf(): TestHttpReply {
  return answerOf(0, { balance: 12345.67 });
}
