import { afterEach, describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { testTool } from '@leyyo/core/testing';
import { SmsReportSignatureError, smses, type SmsNotification, type SmsReport } from '@leyyo/sms';
import { Sms1s2u } from '@leyyo/sms-1s2u';
import { idOf, KEYS } from './1s2u-api.ts';

afterEach(() => {
  smses.$testReset();
});

const URL_OK = '/sms/1s2u?secret=k';

/** The fields of a delivery report of 1s2u. */
function fieldsOf(extra: Readonly<Record<string, string>> = {}): Record<string, string> {
  return {
    msisdn: '447700900123',
    source: 'Velo',
    sms_id: idOf('447700900123'),
    sent_date: '2027-01-10 12:00:04',
    response: 'DELIVRD',
    ...extra,
  };
}

/** The multipart body `fetch` makes of the fields, as in 1s2u's samples, with its content type. */
async function multipartOf(
  fields: Readonly<Record<string, string>>,
): Promise<Pick<SmsNotification, 'headers' | 'body'>> {
  const form = new FormData();
  for (const [name, value] of Object.entries(fields)) {
    form.append(name, value);
  }
  const response = new Response(form);
  return {
    headers: { 'Content-Type': response.headers.get('content-type') ?? '' },
    body: new Uint8Array(await response.arrayBuffer()),
  };
}

/** The connection of the tests. */
function attached(): Sms1s2u {
  return Sms1s2u.configure({ ...KEYS, reportSecret: 'k' }).attach();
}

describe('delivery reports', () => {
  test('[sms-t1414] a multipart, a url-encoded and a JSON body are the same report, without a time', async () => {
    const sms = attached();
    const expected: SmsReport = {
      messageId: idOf('447700900123'),
      to: '+447700900123',
      status: 'delivered',
      providerStatus: 'DELIVRD',
    };
    const multipart = await multipartOf(fieldsOf());
    const type = String(multipart.headers['Content-Type']);
    for (const notification of [
      multipart,
      {
        ...multipart,
        headers: { 'content-type': type.replace(/boundary=(.+)$/, 'boundary="$1"') },
      },
      { headers: {}, body: new URLSearchParams(fieldsOf()).toString() },
      { headers: {}, body: JSON.stringify(fieldsOf()) },
    ]) {
      assert.deepEqual(await sms.report({ url: URL_OK, ...notification }), [expected]);
    }
  });

  test('[sms-t1415] the statuses and reasons; a report without an id gives none', async () => {
    const sms = attached();
    const read = (extra: Readonly<Record<string, string>>): Promise<readonly SmsReport[]> =>
      sms.report({ url: URL_OK, headers: {}, body: JSON.stringify(fieldsOf(extra)) });
    for (const [response, status, reason] of [
      ['UNDELIV', 'failed', 'UNDELIV'],
      ['EXPIRED', 'expired', 'EXPIRED'],
      ['VELO', 'unknown', 'VELO'],
      ['', 'unknown', undefined],
    ] as const) {
      const [report] = await read({ response });
      assert.equal(report?.status, status, response);
      assert.equal(report.reason, reason, response);
    }
    assert.equal((await read({ msisdn: '' }))[0]?.to, undefined);
    assert.deepEqual(await read({ sms_id: '' }), []);
  });

  test('[sms-t1416] a wrong or missing secret and a body that cannot be read are refused; no reportSecret is a developer error', async () => {
    const sms = attached();
    const body = JSON.stringify(fieldsOf());
    for (const notification of [
      { url: '/sms/1s2u?secret=x', headers: {}, body },
      { url: '/sms/1s2u', headers: {}, body },
      { url: URL_OK, headers: {}, body: '{' },
      { url: URL_OK, headers: { 'content-type': 'multipart/form-data' }, body: '--x' },
    ]) {
      const e = await testTool.rejectionOf(sms.report(notification));
      assert.ok(e instanceof SmsReportSignatureError, JSON.stringify(notification));
    }
    const none = Sms1s2u.named('none').configure(KEYS).attach();
    assert.equal(
      await testTool.rejectionCodeOf(none.report({ url: URL_OK, headers: {}, body })),
      'leyyo.sms.report.no-secret',
    );
  });
});
