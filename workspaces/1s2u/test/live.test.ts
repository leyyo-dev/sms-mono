import { afterAll, describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { config, envSource, provider } from '@leyyo/core';
import { testTool } from '@leyyo/core/testing';
import { smses } from '@leyyo/sms';
import { SMS_1S2U_CONFIG, Sms1s2u } from '@leyyo/sms-1s2u';
import { attachFetch } from './fake-api.ts';
import { vitestKit } from '@leyyo/test/vitest';

// Sends one real SMS through 1s2u when the credentials, the sender and the recipient are set:
// SMS_1S2U_USERNAME, SMS_1S2U_PASSWORD, SMS_1S2U_FROM and SMS_1S2U_TEST_TO. Skipped otherwise; it
// waits for an account. It prints nothing: no secret, no number.
const env = testTool.envOf('SMS_1S2U');
const isSet = ['username', 'password', 'from', 'testTo'].every((key) => env[key] !== undefined);

afterAll(() => {
  smses.$testReset();
  provider.$testClear('http-client');
  config.$testReset();
});

describe.skipIf(!isSet)('live', () => {
  vitestKit.useRealRun({
    package: '@leyyo/sms-1s2u',
    target: '1s2u SMS API',
    kind: 'account',
  });
  test('[sms-t1413] sends one real SMS through 1s2u and answers its message id', async () => {
    attachFetch();
    const sms = Sms1s2u.configure(SMS_1S2U_CONFIG).attach();
    config.load({ sources: [envSource()] });
    await sms.connect();
    try {
      const sent = await sms.send({
        to: env['testTo'] ?? '',
        text: `leyyo sms-1s2u live test ${new Date().toISOString()}`,
      });
      assert.equal(sent.accepted.length, 1);
      assert.notEqual(sent.messageId, '');
    } finally {
      await sms.close();
    }
  }, 60_000);
});
