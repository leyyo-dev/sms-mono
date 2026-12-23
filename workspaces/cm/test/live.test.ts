import { afterAll, describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { config, envSource, provider } from '@leyyo/core';
import { testTool } from '@leyyo/core/testing';
import { smses } from '@leyyo/sms';
import { SMS_CM_CONFIG, SmsCm } from '@leyyo/sms-cm';
import { attachFetch } from './fake-api.ts';
import { vitestKit } from '@leyyo/test/vitest';

// Sends one real SMS through CM.com when the account and the recipient are set:
// SMS_CM_PRODUCT_TOKEN, SMS_CM_FROM and SMS_CM_TEST_TO. Skipped otherwise; it waits for an
// account. It prints nothing: no secret, no number.
const env = testTool.envOf('SMS_CM');
const isSet =
  env['productToken'] !== undefined && env['from'] !== undefined && env['testTo'] !== undefined;

afterAll(() => {
  smses.$testReset();
  provider.$testClear('http-client');
  config.$testReset();
});

describe.skipIf(!isSet)('live', () => {
  vitestKit.useRealRun({
    package: '@leyyo/sms-cm',
    target: 'CM.com Business Messaging API v1.0',
    kind: 'account',
  });
  test('[sms-t719] sends one real SMS through CM.com and answers its reference', async () => {
    attachFetch();
    const sms = SmsCm.configure(SMS_CM_CONFIG).attach();
    config.load({ sources: [envSource()] });
    await sms.connect();
    try {
      const sent = await sms.send({
        to: env['testTo'] ?? '',
        text: `leyyo sms-cm live test ${new Date().toISOString()}`,
      });
      assert.equal(sent.accepted.length, 1);
      assert.notEqual(sent.messageId, '');
    } finally {
      await sms.close();
    }
  }, 60_000);
});
