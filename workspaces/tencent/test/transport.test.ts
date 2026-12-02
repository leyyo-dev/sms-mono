import { describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { smsTransportCheck } from '@leyyo/sms-testing';
import { SmsTencent } from '@leyyo/sms-tencent';

describe('transport policy (common-1660)', () => {
  test('[sms-t319] an http:// endpoint off loopback is refused at attach in production, accepted with insecure; loopback and https go as they are', () => {
    const accepted = smsTransportCheck({
      kind: 'tencent',
      attach: (name, address, insecure) =>
        SmsTencent.named(name)
          .configure({
            secretId: 'id',
            secretKey: 's',
            region: 'ap-guangzhou',
            smsSdkAppId: '1400000000',
            endpoint: address,
            insecure,
          })
          .attach(),
    });
    assert.equal(accepted.length, 1);
  });
});
