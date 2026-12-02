import { describe, onTestFinished, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { config, transportPolicy } from '@leyyo/core';
import { testMatch, testTool } from '@leyyo/core/testing';
import { smses } from '@leyyo/sms';
import { smsTransportCheck } from '@leyyo/sms-testing';
import { SMS_TWILIO_CONFIG, SmsTwilio } from '@leyyo/sms-twilio';

describe('transport policy (common-1660)', () => {
  test('[sms-t320] an http:// baseUrl off loopback is refused at attach in production, accepted with insecure; loopback and https go as they are', () => {
    const accepted = smsTransportCheck({
      kind: 'twilio',
      attach: (name, address, insecure) =>
        SmsTwilio.named(name)
          .configure({
            accountSid: 'AC00000000000000000000000000000000',
            authToken: 't',
            baseUrl: address,
            insecure,
          })
          .attach(),
    });
    assert.equal(accepted.length, 1);
  });

  test('[sms-t305] SMS_TWILIO_INSECURE_REASON gives a config its exception when it is read at start; without it the address is refused', () => {
    onTestFinished(() => {
      smses.$testReset();
      config.$testReset();
      transportPolicy.$testReset();
    });
    const load = (extra: Record<string, string>): void => {
      config.$testReset();
      smses.$testReset();
      config.load({
        sources: [
          testTool.source({
            DEPLOY_ENV: 'production',
            SMS_TWILIO_ACCOUNT_SID: 'AC00000000000000000000000000000000',
            SMS_TWILIO_AUTH_TOKEN: 't',
            SMS_TWILIO_BASE_URL: 'http://api.vendor.example',
            ...extra,
          }),
        ],
      });
    };
    load({});
    assert.equal(
      testTool.codeOf(() => SmsTwilio.configure(SMS_TWILIO_CONFIG).attach().$leyyo.options()),
      'leyyo.core.transport.refused',
    );
    load({ SMS_TWILIO_INSECURE_REASON: 'a fake of the provider on a closed network' });
    SmsTwilio.configure(SMS_TWILIO_CONFIG).attach().$leyyo.options();
    testMatch.like(transportPolicy.exceptions(), [
      { kind: 'twilio', name: 'main', reason: 'a fake of the provider on a closed network' },
    ]);
  });
});
