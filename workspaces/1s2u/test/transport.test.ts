import { describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { smsTransportCheck } from '@leyyo/sms-testing';
import { Sms1s2u } from '@leyyo/sms-1s2u';

describe('transport policy (common-1660)', () => {
  test('[sms-t1412] an http:// baseUrl off loopback is refused at attach in production, accepted with insecure; loopback and https go as they are', () => {
    const accepted = smsTransportCheck({
      kind: '1s2u',
      attach: (name, address, insecure) =>
        Sms1s2u.named(name)
          .configure({ username: 'u', password: 'p', baseUrl: address, insecure })
          .attach(),
    });
    assert.equal(accepted.length, 1);
  });
});
