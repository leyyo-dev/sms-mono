import { describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { smsTransportCheck } from '@leyyo/sms-testing';
import { SmsVonage } from '@leyyo/sms-vonage';

describe('transport policy (common-1660)', () => {
  test('[sms-t322] an http:// baseUrl off loopback is refused at attach in production, accepted with insecure; loopback and https go as they are', () => {
    const accepted = smsTransportCheck({
      kind: 'vonage',
      attach: (name, address, insecure) =>
        SmsVonage.named(name)
          .configure({ apiKey: 'k', apiSecret: 's', baseUrl: address, insecure })
          .attach(),
    });
    assert.equal(accepted.length, 1);
  });
});
