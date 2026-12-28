import { afterEach, describe, test, vi } from 'vitest';
import { strict as assert } from 'node:assert';
import { inspect } from 'node:util';
import { BaseError, config, logger, provider, testResets } from '@leyyo/core';
import { testTool } from '@leyyo/core/testing';
import {
  SmsAuthenticationError,
  SmsProviderError,
  SmsQuotaError,
  SmsRejectedError,
  SmsTimeoutError,
  SmsUnavailableError,
  smses,
  smsMetrics,
  type SmsErrorClass,
} from '@leyyo/sms';
import { SmsKavenegar } from '@leyyo/sms-kavenegar';
import { attachFetch, useFakeApi, type FakeAnswer } from './fake-api.ts';
import { answerOf, closedUrl, ENCODED_KEY, KEYS, sentOf } from './kavenegar-api.ts';

const api = useFakeApi((request) => sentOf(request));

/** Everything written to the console or to stdout and stderr. */
const written: string[] = [];

afterEach(async () => {
  vi.restoreAllMocks();
  written.length = 0;
  smsMetrics.$testReset();
  smses.$testReset();
  provider.$testClear('http-client');
  config.$testReset();
  await testResets.$testRun();
  api.next.length = 0;
});

/** Keeps every line written, whatever writes it. */
function capture(): void {
  for (const k of ['debug', 'error', 'info', 'log', 'warn'] as const) {
    vi.spyOn(console, k).mockImplementation((...parts: unknown[]) => {
      written.push(parts.map((p) => (typeof p === 'string' ? p : inspect(p))).join(' '));
    });
  }
  for (const stream of [process.stdout, process.stderr]) {
    vi.spyOn(stream, 'write').mockImplementation((chunk) => {
      written.push(typeof chunk === 'string' ? chunk : Buffer.from(chunk).toString());
      return true;
    });
  }
}

/** Whether a text shows the API key, as it is or as the path holds it. */
function showsKey(text: string): boolean {
  return [KEYS.apiKey, ENCODED_KEY].some((k) => text.toLowerCase().includes(k.toLowerCase()));
}

/** Every form an error is read or written in: its own fields, its stack, its causes, its JSON. */
function formsOf(e: unknown, depth = 0): string[] {
  if (!(e instanceof Error) || depth > 8) {
    return [inspect(e, { depth: 20, showHidden: true })];
  }
  const own = [
    e.message,
    e.stack ?? '',
    String(e),
    inspect(e, { depth: 20, showHidden: true, maxStringLength: null }),
    JSON.stringify(e),
  ];
  if (e instanceof BaseError) {
    own.push(inspect([e.params, e.sensitive], { depth: 20, showHidden: true }));
    own.push(JSON.stringify([e.params, e.sensitive]));
  }
  const causes: unknown[] = [...(e instanceof BaseError ? e.$causes : []), e.cause];
  return [...own, ...causes.filter((c) => c !== undefined).flatMap((c) => formsOf(c, depth + 1))];
}

/** A connection to an address, open. */
async function connected(name: string, baseUrl: string): Promise<SmsKavenegar> {
  const sms = SmsKavenegar.named(name)
    .configure({ ...KEYS, baseUrl, callTimeoutMs: 300 })
    .attach();
  await sms.connect();
  return sms;
}

describe('the API key of the path', () => {
  test('[sms-t1212] never reaches an error, its causes, a log line or a metric, however a call fails', async () => {
    const infra = testTool.infra();
    capture();
    attachFetch();
    const sms = await connected('main', api.url());
    const off = await connected('off', await closedUrl());
    const html = { 'content-type': 'text/html' };
    const cases: [string, FakeAnswer | undefined, SmsErrorClass][] = [
      ['a code of an error status', answerOf(403), SmsAuthenticationError],
      ['a code in a 200', answerOf(418, null, 200), SmsQuotaError],
      ['an error status without a body', { status: 500 }, SmsProviderError],
      [
        'an error page that shows the address',
        { status: 404, headers: html, body: `No page at /v1/${ENCODED_KEY}/ (${KEYS.apiKey})` },
        SmsRejectedError,
      ],
      [
        'a body that is no JSON',
        { status: 200, headers: { 'content-type': 'application/json' }, body: '{"return":' },
        SmsProviderError,
      ],
      ['a page in a 200', { status: 200, headers: html, body: ENCODED_KEY }, SmsProviderError],
      ['no answer in time', 'hang', SmsTimeoutError],
      ['a server not reached', undefined, SmsUnavailableError],
    ];
    const log = logger.named('leyyo.sms.kavenegar.KeyLeakTest');
    for (const [what, answer, cls] of cases) {
      const connection = answer === undefined ? off : sms;
      for (const run of [
        () => connection.send({ to: '+989120000001', text: 'Hi' }),
        () => connection.send({ to: '+989120000001', template: { id: 't', data: { token: '1' } } }),
        () => connection.ping(),
      ]) {
        if (answer !== undefined) {
          api.next.push(answer);
        }
        const e = await testTool.rejectionOf(run);
        assert.ok(e instanceof cls, `${what}: ${inspect(e)}`);
        assert.equal(formsOf(e).some(showsKey), false, what);
        written.length = 0;
        log.error('a send failed', e);
        // The line is there, and without the key.
        assert.ok(written.join('\n').includes('a send failed'), what);
        assert.equal(written.some(showsKey), false, what);
      }
    }
    // An error of the client the application made through `native`, mapped by hand.
    api.next.push({ status: 500 });
    const raw = await testTool.rejectionOf(sms.native.post(`v1/${ENCODED_KEY}/sms/send.json`, ''));
    assert.equal(formsOf(raw).some(showsKey), true);
    assert.equal(formsOf(sms.mapError(raw)).some(showsKey), false);
    // The metrics measured the calls, none with the key.
    const metrics = [...infra.metrics.values()].map((m) => JSON.stringify([m.spec, m.calls]));
    assert.ok(metrics.some((m) => m.includes('"main"')));
    assert.equal(metrics.some(showsKey), false);
  });

  test('[sms-t1211] never reaches a line the driver, the base or the client writes itself', async () => {
    capture();
    attachFetch();
    const sms = await connected('main', api.url());
    await sms.send({ to: '+989120000001', text: 'Hi' });
    api.next.push({ status: 503 });
    await assert.rejects(sms.send({ to: '+989120000001', text: 'Hi' }), SmsUnavailableError);
    await sms.close();
    assert.equal(written.some(showsKey), false);
    // The key did go in the path, encoded.
    assert.ok(api.requests().some((r) => r.url.includes(`/v1/${ENCODED_KEY}/sms/send.json`)));
  });
});
