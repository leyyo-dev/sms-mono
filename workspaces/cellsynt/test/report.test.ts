import { afterEach, describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { testTool } from '@leyyo/core/testing';
import { SmsReportSignatureError, smses } from '@leyyo/sms';
import { SmsCellsynt } from '@leyyo/sms-cellsynt';
import { KEYS } from './cellsynt-api.ts';

afterEach(() => {
  smses.$testReset();
});

describe('delivery reports', () => {
  test('[sms-t652] a report from the query of a GET, its status mapped; a wrong or missing secret is refused', async () => {
    const sms = SmsCellsynt.configure({ ...KEYS, reportSecret: 'k' }).attach();
    const of = async (query: string) =>
      sms.report({ url: `/sms/cellsynt?secret=k&${query}`, headers: {}, body: '' });
    const cases: [string, string, string | null][] = [
      ['delivered', 'delivered', null],
      ['buffered', 'queued', null],
      ['failed', 'failed', 'failed'],
      ['other', 'unknown', 'other'],
    ];
    for (const [providerStatus, status, reason] of cases) {
      const reports = await of(
        `trackingid=92dff27302b754424242fb204620dc18&status=${providerStatus}&destination=00447700900123`,
      );
      assert.deepEqual(
        reports.map((r) => [r.messageId, r.to, r.status, r.providerStatus, r.reason ?? null]),
        [['92dff27302b754424242fb204620dc18', '+447700900123', status, providerStatus, reason]],
      );
    }
    // A form body is read too; no tracking id gives no report.
    const posted = await sms.report({
      url: '/sms/cellsynt?secret=k',
      headers: {},
      body: 'trackingid=abc&status=delivered',
    });
    assert.deepEqual(
      posted.map((r) => [r.messageId, r.to ?? null, r.status]),
      [['abc', null, 'delivered']],
    );
    assert.deepEqual(await of('status=delivered'), []);
    const wrong = await testTool.rejectionOf(
      sms.report({ url: '/sms/cellsynt?secret=x&trackingid=a', headers: {}, body: '' }),
    );
    assert.ok(wrong instanceof SmsReportSignatureError);
    const none = SmsCellsynt.named('none').configure(KEYS).attach();
    assert.equal(
      await testTool.rejectionCodeOf(
        none.report({ url: '/sms/cellsynt?trackingid=a', headers: {}, body: '' }),
      ),
      'leyyo.sms.report.no-secret',
    );
  });
});
