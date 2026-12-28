import { describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { config, provider, transportPolicy } from '@leyyo/core';
import { testTool } from '@leyyo/core/testing';
import { smses } from '@leyyo/sms';
import { smsTransportCheck } from '@leyyo/sms-testing';
import { SmsSmseagle } from '@leyyo/sms-smseagle';
import { attachFetch } from './fake-api.ts';

describe('transport policy (common-1660)', () => {
  test('[sms-t1491] an http:// baseUrl off loopback is refused at attach in production, accepted with insecure; loopback and https go as they are', () => {
    const accepted = smsTransportCheck({
      kind: 'smseagle',
      attach: (name, address, insecure) =>
        SmsSmseagle.named(name)
          .configure({ accessToken: 'k', baseUrl: address, insecure })
          .attach(),
    });
    assert.equal(accepted.length, 1);
  });

  test('[sms-t1492] a private address is no exception: http:// to it needs insecure or a trusted host, and then opens', async () => {
    attachFetch();
    const source = {
      DEPLOY_ENV: 'production',
      TRANSPORT_TRUSTED_HOSTS: 'sms-gateway.velo.example',
      TRANSPORT_TRUSTED_REASON: 'a closed network for the gateway',
    };
    config.load({ sources: [testTool.source(source)] });
    const device = (name: string, baseUrl: string, reason?: string): SmsSmseagle =>
      SmsSmseagle.named(name)
        .configure({
          accessToken: 'k',
          baseUrl,
          ...(reason === undefined ? {} : { insecure: { reason } }),
        })
        .attach();
    try {
      for (const [index, host] of ['10.20.30.40', '192.168.0.100', 'smseagle'].entries()) {
        assert.equal(
          testTool.codeOf(() => device(`plain-${String(index)}`, `http://${host}`)),
          'leyyo.core.transport.refused',
        );
      }
      const own = device('own', 'http://192.168.0.100', 'a closed network for the gateway');
      await own.connect();
      assert.equal(own.isConnected, true);
      const trusted = device('trusted', 'http://sms-gateway.velo.example');
      await trusted.connect();
      assert.equal(trusted.isConnected, true);
    } finally {
      smses.$testReset();
      provider.$testClear('http-client');
      config.$testReset();
      transportPolicy.$testReset();
    }
  });
});
