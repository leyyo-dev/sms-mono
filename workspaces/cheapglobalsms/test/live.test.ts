import { afterAll, describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { config, envSource, provider } from '@leyyo/core';
import { testTool } from '@leyyo/core/testing';
import { smses } from '@leyyo/sms';
import { SMS_CHEAPGLOBALSMS_CONFIG, SmsCheapglobalsms } from '@leyyo/sms-cheapglobalsms';
import { attachFetch } from './fake-api.ts';
import { vitestKit } from '@leyyo/test/vitest';

// Sends one real SMS through CheapGlobalSMS when the account and the recipient are set:
// SMS_CHEAPGLOBALSMS_SUB_ACCOUNT, SMS_CHEAPGLOBALSMS_PASSWORD and
// SMS_CHEAPGLOBALSMS_TEST_TO. Skipped otherwise; it waits for an account. It prints nothing: no secret,
// no number.
const env = testTool.envOf('SMS_CHEAPGLOBALSMS');
const isSet = ['subAccount', 'password', 'testTo'].every((i) => env[i] !== undefined);

afterAll(() => {
  smses.$testReset();
  provider.$testClear('http-client');
  config.$testReset();
});

describe.skipIf(!isSet)('live', () => {
  vitestKit.useRealRun({
    package: '@leyyo/sms-cheapglobalsms',
    target: 'CheapGlobalSMS API',
    kind: 'account',
  });
  test('[sms-t1586] sends one real SMS through CheapGlobalSMS and answers its id', async () => {
    attachFetch();
    const sms = SmsCheapglobalsms.configure(SMS_CHEAPGLOBALSMS_CONFIG).attach();
    config.load({ sources: [envSource()] });
    await sms.connect();
    try {
      await sms.ping();
      const sent = await sms.send({
        to: env['testTo'] ?? '',
        text: `leyyo sms-cheapglobalsms live test ${new Date().toISOString()}`,
      });
      assert.equal(sent.accepted.length, 1);
      assert.notEqual(sent.messageId, '');
    } finally {
      await sms.close();
    }
  }, 60_000);
});
