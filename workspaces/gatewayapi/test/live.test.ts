import { afterAll, describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { config, envSource, provider } from '@leyyo/core';
import { testTool } from '@leyyo/core/testing';
import { smses } from '@leyyo/sms';
import { SMS_GATEWAYAPI_CONFIG, SmsGatewayapi } from '@leyyo/sms-gatewayapi';
import { attachFetch } from './fake-api.ts';
import { vitestKit } from '@leyyo/test/vitest';

// Sends one real SMS through GatewayAPI when the account and the recipient are set:
// SMS_GATEWAYAPI_TOKEN, SMS_GATEWAYAPI_FROM and SMS_GATEWAYAPI_TEST_TO (SMS_GATEWAYAPI_REGION=eu
// for an EU account). Skipped otherwise; it waits for an account. It prints nothing: no secret,
// no number.
const env = testTool.envOf('SMS_GATEWAYAPI');
const isSet =
  env['token'] !== undefined && env['from'] !== undefined && env['testTo'] !== undefined;

afterAll(() => {
  smses.$testReset();
  provider.$testClear('http-client');
  config.$testReset();
});

describe.skipIf(!isSet)('live', () => {
  vitestKit.useRealRun({
    package: '@leyyo/sms-gatewayapi',
    target: 'GatewayAPI Mobile Messaging API',
    kind: 'account',
  });
  test('[sms-t958] sends one real SMS through GatewayAPI and answers its message id', async () => {
    attachFetch();
    const sms = SmsGatewayapi.configure(SMS_GATEWAYAPI_CONFIG).attach();
    config.load({ sources: [envSource()] });
    await sms.connect();
    try {
      const sent = await sms.send({
        to: env['testTo'] ?? '',
        text: `leyyo sms-gatewayapi live test ${new Date().toISOString()}`,
      });
      assert.equal(sent.accepted.length, 1);
      assert.notEqual(sent.messageId, '');
    } finally {
      await sms.close();
    }
  }, 60_000);
});
