import { afterAll, describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { config, envSource, provider } from '@leyyo/core';
import { testTool } from '@leyyo/core/testing';
import { smses } from '@leyyo/sms';
import { SMS_SMSGATEWAYHUB_CONFIG, SmsSmsgatewayhub } from '@leyyo/sms-smsgatewayhub';
import { attachFetch } from './fake-api.ts';
import { vitestKit } from '@leyyo/test/vitest';

// Sends one real SMS through SMSGatewayHub when the key, the sender, the text and the recipient are
// set: SMS_SMSGATEWAYHUB_API_KEY, SMS_SMSGATEWAYHUB_FROM, SMS_SMSGATEWAYHUB_TEST_TEXT (it has to
// match the DLT template) and SMS_SMSGATEWAYHUB_TEST_TO, with the DLT ids or the channel
// `international`. Skipped otherwise; it waits for an account. It prints nothing: no secret, no
// number.
const env = testTool.envOf('SMS_SMSGATEWAYHUB');
const isSet = ['apiKey', 'from', 'testText', 'testTo'].every((key) => env[key] !== undefined);

afterAll(() => {
  smses.$testReset();
  provider.$testClear('http-client');
  config.$testReset();
});

describe.skipIf(!isSet)('live', () => {
  vitestKit.useRealRun({
    package: '@leyyo/sms-smsgatewayhub',
    target: 'SMSGatewayHub SMS API',
    kind: 'account',
  });
  test('[sms-t1646] sends one real SMS through SMSGatewayHub and answers its job', async () => {
    attachFetch();
    const sms = SmsSmsgatewayhub.configure(SMS_SMSGATEWAYHUB_CONFIG).attach();
    config.load({ sources: [envSource()] });
    await sms.connect();
    try {
      const sent = await sms.send({
        to: env['testTo'] ?? '',
        text: env['testText'] ?? '',
      });
      assert.equal(sent.accepted.length, 1);
      assert.notEqual(sent.messageId, '');
    } finally {
      await sms.close();
    }
  }, 60_000);
});
