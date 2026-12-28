import { afterAll, describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { config, envSource, provider } from '@leyyo/core';
import { testTool } from '@leyyo/core/testing';
import { smses } from '@leyyo/sms';
import { SMS_ISMS_CONFIG, SmsIsms } from '@leyyo/sms-isms';
import { attachFetch } from './fake-api.ts';
import { vitestKit } from '@leyyo/test/vitest';

// Sends one real SMS through iSMS when the account and the recipient are set:
// SMS_ISMS_USERNAME, SMS_ISMS_PASSWORD and
// SMS_ISMS_TEST_TO. Skipped otherwise; it waits for an account. It prints nothing: no secret,
// no number.
const env = testTool.envOf('SMS_ISMS');
const isSet = ['username', 'password', 'testTo'].every((i) => env[i] !== undefined);

afterAll(() => {
  smses.$testReset();
  provider.$testClear('http-client');
  config.$testReset();
});

describe.skipIf(!isSet)('live', () => {
  vitestKit.useRealRun({
    package: '@leyyo/sms-isms',
    target: 'iSMS API',
    kind: 'account',
  });
  test('[sms-t1608] sends one real SMS through iSMS and answers its sms_id', async () => {
    attachFetch();
    const sms = SmsIsms.configure(SMS_ISMS_CONFIG).attach();
    config.load({ sources: [envSource()] });
    await sms.connect();
    try {
      await sms.ping();
      const sent = await sms.send({
        to: env['testTo'] ?? '',
        text: `leyyo sms-isms live test ${new Date().toISOString()}`,
      });
      assert.equal(sent.accepted.length, 1);
      assert.notEqual(sent.messageId, '');
    } finally {
      await sms.close();
    }
  }, 60_000);
});
