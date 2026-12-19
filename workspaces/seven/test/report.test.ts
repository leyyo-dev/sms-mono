import { afterEach, describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { testTool } from '@leyyo/core/testing';
import { SmsReportSignatureError, smses } from '@leyyo/sms';
import { SmsSeven } from '@leyyo/sms-seven';
import { dlrOf, KEYS, signedReport } from './seven-api.ts';

/** The address of the webhook as it was given to seven.io. */
const URL_OF_HOOK = 'https://velo.example/sms/seven';

afterEach(() => {
  smses.$testReset();
});

describe('delivery reports', () => {
  test('[sms-t851] a signed dlr webhook, by its status; the time of the status change', async () => {
    const sms = SmsSeven.configure(KEYS).attach();
    const cases: [string, string, string | null][] = [
      ['DELIVERED', 'delivered', null],
      ['TRANSMITTED', 'sent', null],
      ['BUFFERED', 'sent', null],
      ['NOTDELIVERED', 'failed', 'NOTDELIVERED'],
      ['EXPIRED', 'expired', 'EXPIRED'],
      ['REJECTED', 'rejected', 'REJECTED'],
      ['VELO', 'unknown', 'VELO'],
    ];
    for (const [providerStatus, status, reason] of cases) {
      const { headers, body } = signedReport(URL_OF_HOOK, dlrOf('77149843739', providerStatus));
      const reports = await sms.report({ url: URL_OF_HOOK, headers, body });
      assert.deepEqual(
        reports.map((r) => [r.messageId, r.status, r.providerStatus, r.reason ?? null, r.at]),
        [['77149843739', status, providerStatus, reason, '2025-12-18T10:00:00.500Z']],
      );
    }
    // Signed over reportUrl, with X-Account-Id as a sixth line; another event answers no report.
    const sub = SmsSeven.named('sub')
      .configure({ ...KEYS, reportUrl: URL_OF_HOOK })
      .attach();
    const signed = signedReport(URL_OF_HOOK, dlrOf('1', 'DELIVERED'), { accountId: '4242' });
    const reports = await sub.report({ url: '/sms/seven', ...signed });
    assert.equal(reports[0]?.status, 'delivered');
    const inbound = signedReport(URL_OF_HOOK, { webhook_event: 'sms_mo', data: { id: '1' } });
    assert.deepEqual(await sub.report({ url: '/sms/seven', ...inbound }), []);
  });

  test('[sms-t852] refused: another key, another address, a changed body, an old timestamp, a nonce used again, no headers', async () => {
    const sms = SmsSeven.configure(KEYS).attach();
    const refused = async (
      report: Parameters<SmsSeven['report']>[0],
      label: string,
    ): Promise<void> => {
      const e = await testTool.rejectionOf(sms.report(report));
      assert.ok(e instanceof SmsReportSignatureError, `${label}: ${String(e)}`);
    };
    const dlr = dlrOf('77149843739', 'DELIVERED');
    const other = signedReport(URL_OF_HOOK, dlr, { key: 'another-key' });
    await refused({ url: URL_OF_HOOK, ...other }, 'key');
    const elsewhere = signedReport('https://velo.example/other', dlr);
    await refused({ url: URL_OF_HOOK, ...elsewhere }, 'address');
    const changed = signedReport(URL_OF_HOOK, dlr);
    await refused(
      { url: URL_OF_HOOK, headers: changed.headers, body: changed.body.replace('DELIVERED', 'X') },
      'body',
    );
    const old = signedReport(URL_OF_HOOK, dlr, {
      timestampS: Math.floor(Date.now() / 1000) - 120,
    });
    await refused({ url: URL_OF_HOOK, ...old }, 'timestamp');
    const once = signedReport(URL_OF_HOOK, dlr);
    await sms.report({ url: URL_OF_HOOK, ...once });
    await refused({ url: URL_OF_HOOK, ...once }, 'nonce');
    await refused({ url: URL_OF_HOOK, headers: {}, body: once.body }, 'headers');
  });

  test('[sms-t853] no signing key, or no absolute address, is a mistake of the setup', async () => {
    const { apiKey } = KEYS;
    const noKey = SmsSeven.named('no-key').configure({ apiKey }).attach();
    const signed = signedReport(URL_OF_HOOK, dlrOf('1', 'DELIVERED'));
    assert.equal(
      await testTool.rejectionCodeOf(noKey.report({ url: URL_OF_HOOK, ...signed })),
      'leyyo.sms.seven.no-signing-key',
    );
    const sms = SmsSeven.named('relative').configure(KEYS).attach();
    assert.equal(
      await testTool.rejectionCodeOf(sms.report({ url: '/sms/seven', ...signed })),
      'leyyo.sms.seven.report-url',
    );
  });
});
