import type { TestHttpReply, TestHttpRequest } from '@leyyo/test';

/** The account of the tests: a made-up username and API key, and its sender. */
export const KEYS = { username: 'ops@velo.example', apiKey: 'velo/key+4A7F', from: 'Velo' };

/** The message of a request of the fake, as EbulkSMS takes it. */
export interface EbulkBody {
  readonly SMS: {
    readonly auth: Readonly<Record<string, string>>;
    readonly message: Readonly<Record<string, string>>;
    readonly recipients: { readonly gsm: readonly { msidn: string; msgid: string }[] };
    readonly dndsender: string;
  };
}

/** The JSON body of a request of the fake. */
export function bodyOf(request: TestHttpRequest | undefined): EbulkBody {
  return JSON.parse(request?.text ?? '{}') as EbulkBody;
}

/** The only number of a request of the fake. */
export function numberOf(request: TestHttpRequest): string {
  return bodyOf(request).SMS.recipients.gsm[0]?.msidn ?? '';
}

/** An answer with this status, a `200` unless `httpStatus` is given. */
export function answerOf(
  status: string,
  extra: Readonly<Record<string, unknown>> = {},
  httpStatus = 200,
): TestHttpReply {
  return { status: httpStatus, body: { response: { status, ...extra } } };
}

/** How EbulkSMS answers a message it took: the count of its numbers and the units charged. */
export function sentOf(): TestHttpReply {
  return answerOf('SUCCESS', { totalsent: '1', cost: '1' });
}
