import { describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { smsTransportCheck } from '@leyyo/sms-testing';
import { SmsSpirius } from '@leyyo/sms-spirius';

describe('transport policy (common-1660)', () => {
  test('[sms-t892] an http:// baseUrl off loopback is refused at attach in production, accepted with insecure; loopback and https go as they are', () => {
    const accepted = smsTransportCheck({
      kind: 'spirius',
      attach: (name, address, insecure) =>
        SmsSpirius.named(name)
          .configure({ username: 'u', password: 'p', baseUrl: address, insecure })
          .attach(),
    });
    assert.equal(accepted.length, 1);
  });
});
