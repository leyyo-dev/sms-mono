import { describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { smsTransportCheck } from '@leyyo/sms-testing';
import { SmsOvh } from '@leyyo/sms-ovh';
import { KEYS } from './ovh-api.ts';

describe('transport policy (common-1660)', () => {
  test('[sms-t743] an http:// baseUrl off loopback is refused at attach in production, accepted with insecure; loopback and https go as they are', () => {
    const accepted = smsTransportCheck({
      kind: 'ovh',
      attach: (name, address, insecure) =>
        SmsOvh.named(name)
          .configure({ ...KEYS, baseUrl: address, insecure })
          .attach(),
    });
    assert.equal(accepted.length, 1);
  });
});
