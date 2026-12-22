import { afterEach, describe, test, vi } from 'vitest';
import { strict as assert } from 'node:assert';
import { config, envSource, provider } from '@leyyo/core';
import { testMatch, testTool } from '@leyyo/core/testing';
import { SmsInvalidError, SmsQuotaError, smses, type SmsMessage } from '@leyyo/sms';
import { SMS_ALIBABA_CONFIG, SmsAlibaba, type SmsAlibabaOptions } from '@leyyo/sms-alibaba';
import { attachFetch, useFakeApi } from './fake-api.ts';
import { isSigned, KEYS, paramsOf, responseCodeOf, sentOf } from './alibaba-api.ts';

const api = useFakeApi((request) => sentOf(request, api.delivered, '2'));

afterEach(() => {
  smses.$testReset();
  provider.$testClear('http-client');
  config.$testReset();
  vi.unstubAllEnvs();
  api.next.length = 0;
});

/** A connection of an international-site account to the fake, open. */
async function connected(extra: Partial<SmsAlibabaOptions> = {}): Promise<SmsAlibaba> {
  attachFetch();
  const sms = SmsAlibaba.configure({
    ...KEYS,
    baseUrl: api.url(),
    signName: 'Velo',
    templateApi: 'send-message-with-template',
    ...extra,
  }).attach();
  await sms.connect();
  return sms;
}

/** A template message to two numbers of the Chinese mainland. */
const TEMPLATED: SmsMessage = {
  to: ['+8610000000001', '+8610000000002'],
  template: { id: 'SMS_154950909', data: { code: '4821' } },
  reference: 'R-1001',
  tags: ['rental'],
};

describe('SendMessageWithTemplate', () => {
  test('[sms-t1003] a template goes as a signed SendMessageWithTemplate per number, the signature as From', async () => {
    const sms = await connected({ smsUpExtendCode: '90999' });
    const before = api.requests().length;
    const sent = await sms.send(TEMPLATED);
    const requests = api.requests().slice(before);
    assert.equal(requests.length, 2);
    assert.ok(requests.every((r) => isSigned(r)));
    assert.ok(requests.every((r) => r.headers['x-acs-action'] === 'SendMessageWithTemplate'));
    assert.ok(requests.every((r) => r.headers['x-acs-version'] === '2018-05-01'));
    const forms = requests
      .map((r) => paramsOf(r))
      .sort((a, b) => (a['To'] ?? '').localeCompare(b['To'] ?? ''));
    // No reference: the operation has no field for it.
    testMatch.same(forms[0], {
      To: '8610000000001',
      From: 'Velo',
      TemplateCode: 'SMS_154950909',
      TemplateParam: '{"code":"4821"}',
      SmsUpExtendCode: '90999',
    });
    assert.equal(forms[1]?.['To'], '8610000000002');
    testMatch.same([...sent.accepted].sort(), ['+8610000000001', '+8610000000002']);
    assert.ok(sent.results.every((r) => r.segments === 2 && r.messageId?.startsWith('10080303')));
    // A template without data has no TemplateParam.
    await sms.send({ to: '+8610000000001', template: { id: 'SMS_1' } });
    const last = api.requests().at(-1);
    assert.ok(last !== undefined);
    testMatch.same(paramsOf(last), {
      To: '8610000000001',
      From: 'Velo',
      TemplateCode: 'SMS_1',
      SmsUpExtendCode: '90999',
    });
  });

  test('[sms-t1004] refused before the call: a number outside the mainland, no signature, a validity, a sendAt; a text still goes as SendMessageToGlobe', async () => {
    const sms = await connected();
    const before = api.requests().length;
    const cases: [string, SmsMessage][] = [
      ['to', { ...TEMPLATED, to: ['+8610000000001', '+12025550142'] }],
      ['validity', { ...TEMPLATED, validityMs: 60_000 }],
      ['send-at', { ...TEMPLATED, sendAt: new Date(Date.now() + 3_600_000) }],
    ];
    for (const [field, message] of cases) {
      const e = await testTool.rejectionOf(sms.send(message));
      assert.ok(e instanceof SmsInvalidError, `${field}: ${String(e)}`);
      assert.equal(e.params['field'], field);
    }
    assert.equal(api.requests().length, before);
    await sms.send({ from: 'Velo', to: '+12025550142', text: 'Hi' });
    assert.equal(api.requests().at(-1)?.headers['x-acs-action'], 'SendMessageToGlobe');
    smses.$testReset();
    const unsigned = await connected({ signName: undefined });
    const e = await testTool.rejectionOf(unsigned.send(TEMPLATED));
    assert.ok(e instanceof SmsInvalidError);
    assert.equal(e.params['field'], 'from');
  });

  test('[sms-t1005] a ResponseCode that is not OK is its class; SMS_ALIBABA_TEMPLATE_API chooses the operation', async () => {
    const sms = await connected();
    api.next.push(responseCodeOf('QPS_LIMIT_CONTROL'));
    const e = await testTool.rejectionOf(
      sms.send({ to: '+8610000000001', template: { id: 'SMS_1' } }),
    );
    assert.ok(e instanceof SmsQuotaError, String(e));
    assert.equal(e.params['reason'], 'QPS_LIMIT_CONTROL');
    smses.$testReset();
    vi.stubEnv('SMS_ALIBABA_ACCESS_KEY_ID', KEYS.accessKeyId);
    vi.stubEnv('SMS_ALIBABA_ACCESS_KEY_SECRET', KEYS.accessKeySecret);
    vi.stubEnv('SMS_ALIBABA_TEMPLATE_API', 'send-message-with-template');
    const fromEnv = SmsAlibaba.configure(SMS_ALIBABA_CONFIG).attach();
    config.load({ sources: [envSource()] });
    assert.equal(fromEnv.$leyyo.options().templateApi, 'send-message-with-template');
  });
});
