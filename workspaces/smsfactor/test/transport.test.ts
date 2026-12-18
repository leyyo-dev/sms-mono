import { describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { smsTransportCheck } from '@leyyo/sms-testing';
import { SmsSmsfactor } from '@leyyo/sms-smsfactor';

describe('transport policy (common-1660)', () => {
  test('[sms-t691] an http:// baseUrl off loopback is refused at attach in production, accepted with insecure; loopback and https go as they are', () => {
    const accepted = smsTransportCheck({
      kind: 'smsfactor',
      attach: (name, address, insecure) =>
        SmsSmsfactor.named(name).configure({ token: 't', baseUrl: address, insecure }).attach(),
    });
    assert.equal(accepted.length, 1);
  });
});
