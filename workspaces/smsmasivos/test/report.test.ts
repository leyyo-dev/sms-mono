import { afterEach, describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { testTool } from '@leyyo/core/testing';
import { SmsReportSignatureError, smses, type SmsReport } from '@leyyo/sms';
import { SmsSmsmasivos } from '@leyyo/sms-smsmasivos';
import { KEYS } from './smsmasivos-api.ts';

afterEach(() => {
  smses.$testReset();
});

/** The address of the reports, with the secret of the connection. */
const ADDRESS = '/sms/masivos?secret=k';

/** The fields of a delivery status. */
function fieldsOf(extra: Readonly<Record<string, string>> = {}): Record<string, string> {
  return {
    type: 'confirmation',
    reference: 'ref-0001',
    status: '0',
    number: '525500000001',
    date: '20261228101500',
    ...extra,
  };
}

/** The connection of the tests. */
function attached(): SmsSmsmasivos {
  return SmsSmsmasivos.configure({ ...KEYS, reportSecret: 'k' }).attach();
}

const DELIVERED: SmsReport = {
  messageId: 'ref-0001',
  to: '+525500000001',
  status: 'delivered',
  providerStatus: '0',
};

describe('delivery reports', () => {
  test('[sms-t1777] a GET with the fields in its address, a url-encoded and a multipart POST are the same report', async () => {
    const sms = attached();
    const query = new URLSearchParams(fieldsOf()).toString();
    const form = new FormData();
    for (const [name, value] of Object.entries(fieldsOf())) {
      form.append(name, value);
    }
    const multipart = new Response(form);
    const type = multipart.headers.get('content-type') ?? '';
    const parts = new Uint8Array(await multipart.arrayBuffer());
    for (const notification of [
      { url: `${ADDRESS}&${query}`, headers: {}, body: '' },
      { url: ADDRESS, headers: {}, body: query },
      { url: ADDRESS, headers: { 'Content-Type': type }, body: parts },
      {
        url: ADDRESS,
        headers: { 'content-type': type.replace(/boundary=(.+)$/, 'boundary="$1"') },
        body: parts,
      },
    ]) {
      assert.deepEqual(await sms.report(notification), [DELIVERED]);
    }
  });

  test('[sms-t1778] every status, its reason, and a number without the country code', async () => {
    const sms = attached();
    const read = async (
      extra: Readonly<Record<string, string>>,
    ): Promise<SmsReport | undefined> => {
      const body = new URLSearchParams(fieldsOf(extra)).toString();
      return (await sms.report({ url: ADDRESS, headers: {}, body }))[0];
    };
    for (const [code, status] of [
      ['1', 'failed'],
      ['2', 'unknown'],
      ['3', 'expired'],
      ['4', 'rejected'],
      ['5', 'unknown'],
      ['6', 'rejected'],
      ['7', 'rejected'],
      ['8', 'failed'],
      ['9', 'rejected'],
      ['10', 'rejected'],
      ['11', 'rejected'],
      ['12', 'unknown'],
      ['13', 'unknown'],
    ] as const) {
      const report = await read({ status: code });
      assert.equal(report?.status, status, code);
      assert.equal(report.reason, code);
    }
    assert.equal((await read({ status: '' }))?.status, 'unknown');
    assert.equal((await read({ number: '5500000002' }))?.to, '+525500000002');
    assert.equal((await read({ number: '25262' }))?.to, undefined);
  });

  test('[sms-t1779] a reply of a recipient and a call without a reference give no report', async () => {
    const sms = attached();
    for (const extra of [{ type: 'response', message: 'Gracias' }, { reference: '' }]) {
      const body = new URLSearchParams(fieldsOf(extra)).toString();
      assert.deepEqual(await sms.report({ url: ADDRESS, headers: {}, body }), []);
    }
  });

  test('[sms-t1780] a wrong or missing secret, a call without fields and a body without a boundary are refused', async () => {
    const sms = attached();
    const body = new URLSearchParams(fieldsOf()).toString();
    for (const notification of [
      { url: '/sms/masivos?secret=x', headers: {}, body },
      { url: '/sms/masivos', headers: {}, body },
      { url: ADDRESS, headers: {}, body: '' },
      { url: ADDRESS, headers: { 'content-type': 'multipart/form-data' }, body },
    ]) {
      const error = await testTool.rejectionOf(sms.report(notification));
      assert.ok(error instanceof SmsReportSignatureError, notification.url);
    }
  });
});
