import { describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { smsTransportCheck } from '@leyyo/sms-testing';
import { SmsJusibe } from '@leyyo/sms-jusibe';

describe('transport policy (common-1660)', () => {
  test('[sms-t1512] an http:// baseUrl off loopback is refused at attach in production, accepted with insecure; loopback and https go as they are', () => {
    const accepted = smsTransportCheck({
      kind: 'jusibe',
      attach: (name, address, insecure) =>
        SmsJusibe.named(name)
          .configure({ publicKey: 'p', accessToken: 'k', baseUrl: address, insecure })
          .attach(),
    });
    assert.equal(accepted.length, 1);
  });
});
