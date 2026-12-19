import { afterEach, describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { testTool } from '@leyyo/core/testing';
import { SmsReportSignatureError, smses } from '@leyyo/sms';
import { SmsGatewayapi } from '@leyyo/sms-gatewayapi';
import { KEYS, signedReport, statusEventOf } from './gatewayapi-api.ts';

afterEach(() => {
  smses.$testReset();
});

describe('delivery reports', () => {
  test('[sms-t953] a signed status event, by its status; the recipient, the error code and the time', async () => {
    const sms = SmsGatewayapi.configure(KEYS).attach();
    const failure = { hex_code: '0x1092', details: 'Operation barred - insufficient funds' };
    const cases: [string, string, string | null, typeof failure | null][] = [
      ['DELIVERED', 'delivered', null, null],
      ['ENROUTE', 'sent', null, null],
      ['BUFFERED', 'sent', null, null],
      ['ACCEPTED', 'sent', null, null],
      ['UNDELIVERABLE', 'failed', '0x1092', failure],
      ['EXPIRED', 'expired', 'EXPIRED', null],
      ['REJECTED', 'rejected', '0x1092', failure],
      ['SKIPPED', 'failed', 'SKIPPED', null],
      ['VELO', 'unknown', 'VELO', null],
    ];
    for (const [providerStatus, status, reason, error] of cases) {
      const signed = signedReport(
        statusEventOf('01JQRJWK259Y1YEECJZB50908V', providerStatus, error),
      );
      const reports = await sms.report(signed);
      assert.deepEqual(
        reports.map((r) => [r.messageId, r.to, r.status, r.providerStatus, r.reason ?? null, r.at]),
        [
          [
            '01JQRJWK259Y1YEECJZB50908V',
            '+447700900123',
            status,
            providerStatus,
            reason,
            '2026-12-18T10:00:00.500Z',
          ],
        ],
      );
    }
    // RCS: READ is delivered.
    const rcs = signedReport(statusEventOf('1', 'READ', null, 'message.status.rcs'));
    assert.equal((await sms.report(rcs))[0]?.status, 'delivered');
  });

  test('[sms-t954] an incoming message is checked and answers no report', async () => {
    const sms = SmsGatewayapi.configure(KEYS).attach();
    const inbound = signedReport({
      event_id: '1',
      timestamp: '2026-12-18T10:00:00+00:00',
      event_type: 'user-message.text.sms',
      event: { msg_id: '1', sender: '447700900123', content: { message: 'Hi' } },
    });
    assert.deepEqual(await sms.report(inbound), []);
    const forged = signedReport({ event_type: 'user-message.text.sms' }, 'another-secret');
    await assert.rejects(sms.report(forged), SmsReportSignatureError);
  });

  test('[sms-t955] refused: another secret, a changed body, another scheme, no header', async () => {
    const sms = SmsGatewayapi.configure(KEYS).attach();
    const refused = async (
      report: Parameters<SmsGatewayapi['report']>[0],
      label: string,
    ): Promise<void> => {
      const e = await testTool.rejectionOf(sms.report(report));
      assert.ok(e instanceof SmsReportSignatureError, `${label}: ${String(e)}`);
    };
    const event = statusEventOf('1', 'DELIVERED');
    await refused(signedReport(event, 'another-secret'), 'secret');
    const changed = signedReport(event);
    await refused(
      { headers: changed.headers, body: changed.body.replace('DELIVERED', 'EXPIRED') },
      'body',
    );
    const hex = changed.headers['Signature']?.slice(3) ?? '';
    await refused({ headers: { Signature: `v2=${hex}` }, body: changed.body }, 'scheme');
    await refused({ headers: {}, body: changed.body }, 'header');
    // The header in another case, the hex in upper case, in a list: taken.
    const reports = await sms.report({
      headers: { signature: `v0=00, v1=${hex.toUpperCase()}` },
      body: changed.body,
    });
    assert.equal(reports[0]?.status, 'delivered');
  });

  test('[sms-t956] no secret is a mistake of the setup', async () => {
    const noSecret = SmsGatewayapi.named('no-secret').configure({ token: KEYS.token }).attach();
    assert.equal(
      await testTool.rejectionCodeOf(
        noSecret.report(signedReport(statusEventOf('1', 'DELIVERED'))),
      ),
      'leyyo.sms.gatewayapi.no-report-secret',
    );
  });
});
