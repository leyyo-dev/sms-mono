import { describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { smsTransportCheck } from '@leyyo/sms-testing';
import { SmsBandwidth } from '@leyyo/sms-bandwidth';
import { KEYS } from './bandwidth-api.ts';

describe('transport policy (common-1660)', () => {
  test('[sms-t837] an http:// baseUrl off loopback is refused at attach in production, accepted with insecure; loopback and https go as they are', () => {
    const accepted = smsTransportCheck({
      kind: 'bandwidth',
      attach: (name, address, insecure) =>
        SmsBandwidth.named(name)
          .configure({ ...KEYS, baseUrl: address, insecure })
          .attach(),
    });
    assert.equal(accepted.length, 1);
  });
});
