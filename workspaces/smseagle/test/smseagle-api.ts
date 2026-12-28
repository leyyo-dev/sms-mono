import type { TestHttpReply, TestHttpRequest } from '@leyyo/test';

/** The device of the tests: a made-up API v2 key. */
export const KEYS = { accessToken: 'velo/eagle+4A7F' };

/** The JSON body of a request of the fake. */
export function bodyOf(request: TestHttpRequest | undefined): Readonly<Record<string, unknown>> {
  return JSON.parse(request?.text ?? '{}') as Record<string, unknown>;
}

/** The answer of the device for one recipient it queued. */
export function queuedOf(number: string, id: number): Record<string, unknown> {
  return { status: 'queued', message: 'OK', number, id };
}

/** How the device answers: its version, or every recipient of the send queued. */
export function sentOf(request: TestHttpRequest): TestHttpReply {
  if (request.method === 'GET') {
    return { status: 200, body: { current_version: '7.00', update_available: null } };
  }
  const to = bodyOf(request)['to'] as readonly string[];
  return { status: 200, body: to.map((number, index) => queuedOf(number, 1821 + index)) };
}

/** A `400` of the device, which names a field. */
export function fieldOf(field: string, text = 'This value should not be blank.'): TestHttpReply {
  return { status: 400, body: { message: { [field]: text } } };
}

/** Another error of the device: a text. */
export function errorOf(status: number, message: string): TestHttpReply {
  return { status, body: { message } };
}
