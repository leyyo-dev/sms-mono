import { afterAll, describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { config, envSource, provider } from '@leyyo/core';
import { testTool } from '@leyyo/core/testing';
import { smses } from '@leyyo/sms';
import { SMS_SINCH_CONFIG, SmsSinch } from '@leyyo/sms-sinch';
import { attachFetch } from './fake-api.ts';

// Sends one real SMS through Sinch when the account and the recipient are set:
// SMS_SINCH_SERVICE_PLAN_ID with SMS_SINCH_API_TOKEN (or SMS_SINCH_PROJECT_ID, SMS_SINCH_KEY_ID
// and SMS_SINCH_KEY_SECRET), SMS_SINCH_REGION when not `us`, SMS_SINCH_FROM unless the plan has a
// default originator, and SMS_SINCH_TEST_TO. Skipped otherwise. It prints nothing: no secret, no
// number.
const env = testTool.envOf('SMS_SINCH');
const isSet =
  ((env['servicePlanId'] !== undefined && env['apiToken'] !== undefined) ||
    (env['projectId'] !== undefined &&
      env['keyId'] !== undefined &&
      env['keySecret'] !== undefined)) &&
  env['testTo'] !== undefined;

afterAll(() => {
  smses.$testReset();
  provider.$testClear('http-client');
  config.$testReset();
});

describe.skipIf(!isSet)('[4.1] live', () => {
  test('[4.1.1] sends one SMS through Sinch and answers its batch id', async () => {
    attachFetch();
    const sms = SmsSinch.configure(SMS_SINCH_CONFIG).attach();
    config.load({ sources: [envSource()] });
    await sms.connect();
    try {
      const sent = await sms.send({
        to: env['testTo'] ?? '',
        text: `leyyo sms-sinch live test ${new Date().toISOString()}`,
      });
      assert.equal(sent.accepted.length, 1);
      assert.notEqual(sent.messageId, '');
    } finally {
      await sms.close();
    }
  }, 60_000);
});
