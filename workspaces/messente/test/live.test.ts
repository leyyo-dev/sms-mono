import { afterAll, describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { config, envSource, provider } from '@leyyo/core';
import { testTool } from '@leyyo/core/testing';
import { smses } from '@leyyo/sms';
import { SMS_MESSENTE_CONFIG, SmsMessente } from '@leyyo/sms-messente';
import { attachFetch } from './fake-api.ts';
import { vitestKit } from '@leyyo/test/vitest';

// Sends one real SMS through Messente when the account and the recipient are set:
// SMS_MESSENTE_USERNAME, SMS_MESSENTE_PASSWORD and SMS_MESSENTE_TEST_TO (SMS_MESSENTE_FROM
// optional). Skipped otherwise; it waits for an account. It prints nothing: no secret, no number.
const env = testTool.envOf('SMS_MESSENTE');
const isSet =
  env['username'] !== undefined && env['password'] !== undefined && env['testTo'] !== undefined;

afterAll(() => {
  smses.$testReset();
  provider.$testClear('http-client');
  config.$testReset();
});

describe.skipIf(!isSet)('live', () => {
  vitestKit.useRealRun({
    package: '@leyyo/sms-messente',
    target: 'Messente Omnichannel API v1',
    kind: 'account',
  });
  test('[sms-t829] sends one real SMS through Messente and answers its message id', async () => {
    attachFetch();
    const sms = SmsMessente.configure(SMS_MESSENTE_CONFIG).attach();
    config.load({ sources: [envSource()] });
    await sms.connect();
    try {
      const sent = await sms.send({
        to: env['testTo'] ?? '',
        text: `leyyo sms-messente live test ${new Date().toISOString()}`,
      });
      assert.equal(sent.accepted.length, 1);
      assert.notEqual(sent.messageId, '');
    } finally {
      await sms.close();
    }
  }, 60_000);
});
