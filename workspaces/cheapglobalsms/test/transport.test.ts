import { describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { smsTransportCheck } from '@leyyo/sms-testing';
import { SmsCheapglobalsms } from '@leyyo/sms-cheapglobalsms';

describe('transport policy (common-1660)', () => {
  test('[sms-t1585] an http:// baseUrl off loopback is refused at attach in production, accepted with insecure; loopback and https go as they are', () => {
    const accepted = smsTransportCheck({
      kind: 'cheapglobalsms',
      attach: (name, address, insecure) =>
        SmsCheapglobalsms.named(name)
          .configure({ subAccount: 'l', password: 'k', baseUrl: address, insecure })
          .attach(),
    });
    assert.equal(accepted.length, 1);
  });
});
