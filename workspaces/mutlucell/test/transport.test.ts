import { describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { smsTransportCheck } from '@leyyo/sms-testing';
import { SmsMutlucell } from '@leyyo/sms-mutlucell';

describe('transport policy (common-1660)', () => {
  test('[sms-t314] an http:// baseUrl off loopback is refused at attach in production, accepted with insecure; loopback and https go as they are', () => {
    const accepted = smsTransportCheck({
      kind: 'mutlucell',
      attach: (name, address, insecure) =>
        SmsMutlucell.named(name)
          .configure({ username: 'u', password: 'p', baseUrl: address, insecure })
          .attach(),
    });
    assert.equal(accepted.length, 1);
  });
});
