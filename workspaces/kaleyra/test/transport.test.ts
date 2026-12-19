import { describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { smsTransportCheck } from '@leyyo/sms-testing';
import { SmsKaleyra } from '@leyyo/sms-kaleyra';

describe('transport policy (common-1660)', () => {
  test('[sms-t814] an http:// baseUrl off loopback is refused at attach in production, accepted with insecure; loopback and https go as they are', () => {
    const accepted = smsTransportCheck({
      kind: 'kaleyra',
      attach: (name, address, insecure) =>
        SmsKaleyra.named(name)
          .configure({ sid: 's', apiKey: 'k', baseUrl: address, insecure })
          .attach(),
    });
    assert.equal(accepted.length, 1);
  });
});
