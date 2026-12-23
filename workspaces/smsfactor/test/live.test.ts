import { afterAll, describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { config, envSource, provider } from '@leyyo/core';
import { testTool } from '@leyyo/core/testing';
import { smses } from '@leyyo/sms';
import { SMS_SMSFACTOR_CONFIG, SmsSmsfactor } from '@leyyo/sms-smsfactor';
import { attachFetch } from './fake-api.ts';
import { vitestKit } from '@leyyo/test/vitest';

// Sends one real SMS through SMSFactor when the account and the recipient are set:
// SMS_SMSFACTOR_TOKEN and SMS_SMSFACTOR_TEST_TO (SMS_SMSFACTOR_FROM optional: SMSFactor's number
// without it). Skipped otherwise. It prints nothing: no secret, no number. It waits for an account.
const env = testTool.envOf('SMS_SMSFACTOR');
const isSet = env['token'] !== undefined && env['testTo'] !== undefined;

afterAll(() => {
  smses.$testReset();
  provider.$testClear('http-client');
  config.$testReset();
});

describe.skipIf(!isSet)('live', () => {
  vitestKit.useRealRun({
    package: '@leyyo/sms-smsfactor',
    target: 'SMSFactor SMS API',
    kind: 'account',
  });
  test('[sms-t692] sends one real SMS through SMSFactor and answers its ticket', async () => {
    attachFetch();
    const sms = SmsSmsfactor.configure(SMS_SMSFACTOR_CONFIG).attach();
    config.load({ sources: [envSource()] });
    await sms.connect();
    try {
      await sms.ping();
      const sent = await sms.send({
        to: env['testTo'] ?? '',
        text: `leyyo sms-smsfactor live test ${new Date().toISOString()}`,
      });
      assert.equal(sent.accepted.length, 1);
      assert.notEqual(sent.messageId, '');
    } finally {
      await sms.close();
    }
  }, 60_000);
});
