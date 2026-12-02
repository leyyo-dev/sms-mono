import { describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { smsTransportCheck } from '@leyyo/sms-testing';
import { SmsSinch } from '@leyyo/sms-sinch';

describe('transport policy (common-1660)', () => {
  test('[sms-t317] an http:// baseUrl off loopback is refused at attach in production, accepted with insecure; loopback and https go as they are', () => {
    const accepted = smsTransportCheck({
      kind: 'sinch',
      attach: (name, address, insecure) =>
        SmsSinch.named(name)
          .configure({ servicePlanId: 'plan', apiToken: 't', baseUrl: address, insecure })
          .attach(),
    });
    assert.equal(accepted.length, 1);
  });
});
