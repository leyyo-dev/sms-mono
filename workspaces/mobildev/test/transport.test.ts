import { describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { smsTransportCheck } from '@leyyo/sms-testing';
import { SmsMobildev } from '@leyyo/sms-mobildev';

describe('transport policy (common-1660)', () => {
  test('[sms-t313] an http:// baseUrl off loopback is refused at attach in production, accepted with insecure; loopback and https go as they are', () => {
    const accepted = smsTransportCheck({
      kind: 'mobildev',
      attach: (name, address, insecure) =>
        SmsMobildev.named(name)
          .configure({ username: 'u', password: 'p', baseUrl: address, insecure })
          .attach(),
    });
    assert.equal(accepted.length, 1);
  });
});
