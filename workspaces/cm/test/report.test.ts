import { afterEach, describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { testTool } from '@leyyo/core/testing';
import { SmsReportSignatureError, smses } from '@leyyo/sms';
import { SmsCm } from '@leyyo/sms-cm';
import { KEYS } from './cm-api.ts';

afterEach(() => {
  smses.$testReset();
});

/** A status report of CM.com's JSON webhook, one `msg`. */
function reportOf(msg: Record<string, unknown>): string {
  return JSON.stringify({ messages: { msg } });
}

describe('status reports', () => {
  test('[sms-t717] a JSON report by its status code, keyed by the reference; a wrong secret is refused', async () => {
    const sms = SmsCm.configure({ ...KEYS, reportSecret: 'k' }).attach();
    const delivered = reportOf({
      received: '2026-12-18T10:00:00',
      to: '00447700900123',
      reference: 'a1b2',
      status: { code: '2', errorCode: '', errorDescription: '' },
      operator: '23415',
    });
    const failed = reportOf({
      to: '0012025550142',
      reference: 'a1b2',
      status: { code: 3, errorCode: '24', errorDescription: 'Recipient unreachable' },
    });
    const read = async (body: string): Promise<unknown[]> =>
      (await sms.report({ url: '/reports?secret=k', headers: {}, body })).map((r) => [
        r.messageId,
        r.to ?? null,
        r.status,
        r.providerStatus,
        r.reason ?? null,
        r.at ?? null,
      ]);
    assert.deepEqual(await read(delivered), [
      ['a1b2', '+447700900123', 'delivered', '2', null, null],
    ]);
    assert.deepEqual(await read(failed), [['a1b2', '+12025550142', 'failed', '3', '24', null]]);
    // A list of messages, and one without a reference left out.
    const list = JSON.stringify({
      messages: {
        msg: [
          { to: '0012025550142', reference: 'c3', status: { code: '1', errorCode: '23' } },
          { to: '0012025550143', status: { code: '2' } },
          { to: '0012025550144', reference: 'c4', status: { code: '0' } },
        ],
      },
    });
    assert.deepEqual(await read(list), [
      ['c3', '+12025550142', 'rejected', '1', '23', null],
      ['c4', '+12025550144', 'sent', '0', null, null],
    ]);
    const wrong = await testTool.rejectionOf(
      sms.report({ url: '/reports?secret=x', headers: {}, body: delivered }),
    );
    assert.ok(wrong instanceof SmsReportSignatureError);
    const noMsg = await testTool.rejectionOf(
      sms.report({ url: '/reports?secret=k', headers: {}, body: '{"messages":{}}' }),
    );
    assert.ok(noMsg instanceof SmsReportSignatureError);
  });
});
