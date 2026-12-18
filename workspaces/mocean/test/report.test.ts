import { afterEach, describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import type { DeveloperError } from '@leyyo/core';
import { testTool } from '@leyyo/core/testing';
import { SmsReportSignatureError, smses } from '@leyyo/sms';
import { SmsMocean } from '@leyyo/sms-mocean';
import { TOKEN } from './mocean-api.ts';

afterEach(() => {
  smses.$testReset();
});

/** A delivery report as Mocean sends it: a form, `mocean-from` the recipient. */
function dlrOf(status: string, code: string, msgid = 'cust20013050311050614001'): string {
  return new URLSearchParams({
    'mocean-from': '447700900123',
    'mocean-to': 'Velo',
    'mocean-dlr-status': status,
    'mocean-msgid': msgid,
    'mocean-error-code': code,
  }).toString();
}

describe('delivery reports', () => {
  test('[sms-t702] a report with the secret of its address is one report, mocean-from the recipient', async () => {
    const sms = SmsMocean.configure({ ...TOKEN, reportSecret: 's3cret' }).attach();
    const url = 'https://velo.example/dlr?secret=s3cret';
    const headers = { 'content-type': 'application/x-www-form-urlencoded' };
    const cases: [string, string, string, string | undefined][] = [
      ['1', '000', 'delivered', undefined],
      ['1', '0', 'delivered', undefined],
      ['2', '054', 'failed', '054'],
      ['3', '052', 'expired', '052'],
      ['9', '255', 'unknown', '255'],
    ];
    for (const [status, code, expected, reason] of cases) {
      const reports = await sms.report({ url, headers, body: dlrOf(status, code) });
      assert.deepEqual(reports, [
        {
          messageId: 'cust20013050311050614001',
          to: '+447700900123',
          status: expected,
          providerStatus: status,
          ...(reason === undefined ? {} : { reason }),
        },
      ]);
    }
    // No message id: nothing to report.
    assert.deepEqual(await sms.report({ url, headers, body: dlrOf('1', '000', '') }), []);
  });

  test('[sms-t703] another secret or none is refused; a connection without one is a developer error', async () => {
    const sms = SmsMocean.configure({ ...TOKEN, reportSecret: 's3cret' }).attach();
    for (const url of ['https://velo.example/dlr?secret=other', 'https://velo.example/dlr']) {
      const error = await testTool.rejectionOf(
        sms.report({ url, headers: {}, body: dlrOf('1', '000') }),
      );
      assert.ok(error instanceof SmsReportSignatureError, url);
    }
    const open = SmsMocean.named('open').configure(TOKEN).attach();
    const error = (await testTool.rejectionOf(
      open.report({ url: 'https://velo.example/dlr?secret=', headers: {}, body: '' }),
    )) as DeveloperError;
    assert.equal(error.code, 'leyyo.sms.report.no-secret');
  });
});
