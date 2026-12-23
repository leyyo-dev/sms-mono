import { afterAll, describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { config, envSource, provider } from '@leyyo/core';
import { testTool } from '@leyyo/core/testing';
import { smses } from '@leyyo/sms';
import { SMS_ACS_CONFIG, SmsAcs } from '@leyyo/sms-acs';
import { attachFetch } from './fake-api.ts';
import { vitestKit } from '@leyyo/test/vitest';

// Sends one real SMS through Azure Communication Services when the resource, the sender and the
// recipient are all set: SMS_ACS_CONNECTION_STRING, or SMS_ACS_ENDPOINT with SMS_ACS_TENANT_ID,
// SMS_ACS_CLIENT_ID and SMS_ACS_CLIENT_SECRET; SMS_ACS_FROM (a number or sender id of the resource)
// and SMS_ACS_TEST_TO. Skipped otherwise. It prints nothing: no secret, no number.
const env = testTool.envOf('SMS_ACS');
const hasKey = env['connectionString'] !== undefined;
const hasEntra = ['endpoint', 'tenantId', 'clientId', 'clientSecret'].every(
  (key) => env[key] !== undefined,
);
const isSet = (hasKey || hasEntra) && env['from'] !== undefined && env['testTo'] !== undefined;

afterAll(() => {
  smses.$testReset();
  provider.$testClear('http-client');
  config.$testReset();
});

describe.skipIf(!isSet)('live', () => {
  vitestKit.useRealRun({
    package: '@leyyo/sms-acs',
    target: 'Azure Communication Services SMS API 2026-01-23',
    kind: 'account',
  });
  test('[sms-t52] sends one SMS through ACS and answers its message id', async () => {
    attachFetch();
    const sms = SmsAcs.configure(SMS_ACS_CONFIG).attach();
    config.load({ sources: [envSource()] });
    await sms.connect();
    try {
      const sent = await sms.send({
        to: env['testTo'] ?? '',
        text: `leyyo sms-acs live test ${new Date().toISOString()}`,
      });
      assert.equal(sent.accepted.length, 1);
      assert.notEqual(sent.messageId, '');
    } finally {
      await sms.close();
    }
  }, 60_000);
});
