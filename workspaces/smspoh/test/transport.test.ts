import { describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { smsTransportCheck } from '@leyyo/sms-testing';
import { SmsSmspoh } from '@leyyo/sms-smspoh';

describe('transport policy (common-1660)', () => {
  test('[sms-t1755] an http:// baseUrl off loopback is refused at attach in production, accepted with insecure; loopback and https go as they are', () => {
    const accepted = smsTransportCheck({
      kind: 'smspoh',
      attach: (name, address, insecure) =>
        SmsSmspoh.named(name)
          .configure({ apiKey: 'k', apiSecret: 's', baseUrl: address, insecure })
          .attach(),
    });
    assert.equal(accepted.length, 1);
  });
});
