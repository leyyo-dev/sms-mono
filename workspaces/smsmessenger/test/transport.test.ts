import { describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { smsTransportCheck } from '@leyyo/sms-testing';
import { SmsSmsmessenger } from '@leyyo/sms-smsmessenger';
import { KEYS } from './smsmessenger-api.ts';

describe('transport policy (common-1660)', () => {
  test('[sms-t1558] an http:// baseUrl off loopback is refused at attach in production, accepted with insecure; loopback and https go as they are', () => {
    const accepted = smsTransportCheck({
      kind: 'smsmessenger',
      attach: (name, address, insecure) =>
        SmsSmsmessenger.named(name)
          .configure({ ...KEYS, baseUrl: address, insecure })
          .attach(),
    });
    assert.equal(accepted.length, 1);
  });
});
