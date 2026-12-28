import { afterEach, describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { testTool } from '@leyyo/core/testing';
import { SmsReportSignatureError, smses, type SmsReport } from '@leyyo/sms';
import { SmsSmseagle } from '@leyyo/sms-smseagle';
import { KEYS } from './smseagle-api.ts';

afterEach(() => {
  smses.$testReset();
});

/** The "API key of your service" of the webhook rule of the tests. */
const SECRET = 'velo webhook+key';

const OPTIONS = { ...KEYS, baseUrl: 'https://sms-gateway.velo.example', reportSecret: SECRET };

/** The parameters of a webhook about an outgoing message, with `extra` over the usual ones. */
function eventOf(extra: object = {}): Record<string, unknown> {
  return {
    sender: '+12025550142',
    timestamp: '20270110120004',
    msgid: 1821,
    modemno: 1,
    text: 'Your bike waits at the branch.',
    status: 'DeliveryOK',
    apikey: SECRET,
    ...extra,
  };
}

describe('delivery reports', () => {
  test('[sms-t1494] a JSON webhook: its id, its status in both spellings of the API, the reason of a failure', async () => {
    const sms = SmsSmseagle.configure(OPTIONS).attach();
    const read = (event: object): Promise<readonly SmsReport[]> =>
      sms.report({ headers: {}, body: JSON.stringify(event) });
    assert.deepEqual(await read(eventOf()), [
      { messageId: '1821', status: 'delivered', providerStatus: 'DeliveryOK' },
    ]);
    const cases: [string, string, boolean][] = [
      ['queued', 'queued', false],
      ['SendingOK', 'sent', false],
      ['SendingOKNoReport', 'sent', false],
      ['sending_ok_no_report', 'sent', false],
      ['DeliveryPending', 'sent', false],
      ['delivery_ok', 'delivered', false],
      ['DeliveryFailed', 'failed', true],
      ['sending_error', 'failed', true],
      ['Error', 'failed', true],
      ['DeliveryUnknown', 'unknown', true],
      ['Reserved', 'unknown', true],
      ['Velo', 'unknown', true],
    ];
    for (const [status, expected, hasReason] of cases) {
      const [report] = await read(eventOf({ status }));
      assert.equal(report?.status, expected, status);
      assert.equal(report.providerStatus, status);
      assert.equal(report.reason, hasReason ? status : undefined);
    }
  });

  test('[sms-t1495] a GET with the parameters in its query, and a url-encoded body', async () => {
    const sms = SmsSmseagle.configure(OPTIONS).attach();
    const fields = new URLSearchParams({
      msgid: '1822',
      status: 'SendingError',
      apikey: SECRET,
    }).toString();
    const expected = [
      {
        messageId: '1822',
        status: 'failed',
        providerStatus: 'SendingError',
        reason: 'SendingError',
      },
    ];
    assert.deepEqual(
      await sms.report({ url: `/sms/smseagle?${fields}`, headers: {}, body: '' }),
      expected,
    );
    assert.deepEqual(
      await sms.report({ url: '/sms/smseagle', headers: {}, body: fields }),
      expected,
    );
  });

  test('[sms-t1496] an incoming message or call, and one without an id, answer no report', async () => {
    const sms = SmsSmseagle.configure(OPTIONS).attach();
    for (const extra of [
      { status: undefined },
      { status: 'accepted' },
      { status: 'rejected' },
      { status: 'ignored' },
      { msgid: undefined },
    ]) {
      const body = JSON.stringify(eventOf(extra));
      assert.deepEqual(await sms.report({ headers: {}, body }), [], JSON.stringify(extra));
    }
  });

  test('[sms-t1497] a wrong key, none, or a body that cannot be read is refused; no reportSecret is a developer error', async () => {
    const sms = SmsSmseagle.configure(OPTIONS).attach();
    for (const body of [
      JSON.stringify(eventOf({ apikey: 'velo' })),
      JSON.stringify(eventOf({ apikey: undefined })),
      JSON.stringify(eventOf({ apikey: [SECRET] })),
      '{',
      '--velo\r\nContent-Disposition: form-data; name="msgid"\r\n\r\n1821\r\n--velo--',
      '',
    ]) {
      const e = await testTool.rejectionOf(sms.report({ headers: {}, body }));
      assert.ok(e instanceof SmsReportSignatureError, `${body}: ${String(e)}`);
    }
    const bare = SmsSmseagle.named('bare')
      .configure({ ...KEYS, baseUrl: OPTIONS.baseUrl })
      .attach();
    assert.equal(
      await testTool.rejectionCodeOf(bare.report({ headers: {}, body: JSON.stringify(eventOf()) })),
      'leyyo.sms.smseagle.no-report-secret',
    );
  });
});
