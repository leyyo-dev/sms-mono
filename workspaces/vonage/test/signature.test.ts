import { afterEach, describe, test, vi } from 'vitest';
import { strict as assert } from 'node:assert';
import { createHash } from 'node:crypto';
import { config, envSource, provider } from '@leyyo/core';
import { testMatch, testTool } from '@leyyo/core/testing';
import { SmsReportSignatureError, smses } from '@leyyo/sms';
import {
  SMS_VONAGE_CONFIG,
  SmsVonage,
  SmsVonageSignatureMethodItems,
  type SmsVonageOptions,
  type SmsVonageSignatureMethod,
} from '@leyyo/sms-vonage';
import en from '../src/assets/i18n/en.json' with { type: 'json' };
import { attachFetch, useFakeApi } from './fake-api.ts';
import { formOf, KEYS, sentOf } from './vonage-api.ts';

const api = useFakeApi(() => sentOf(api.delivered));

afterEach(() => {
  vi.useRealTimers();
  smses.$testReset();
  provider.$testClear('http-client');
  config.$testReset();
  vi.unstubAllEnvs();
  api.next.length = 0;
});

/** Sets the clock (only `Date`; the timers of the HTTP client stay real). */
function at(seconds: number): void {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(seconds * 1000);
}

/** A Vonage connection to the fake, open. */
async function connected(options: SmsVonageOptions): Promise<SmsVonage> {
  attachFetch();
  const sms = SmsVonage.configure({ ...options, baseUrl: api.url() }).attach();
  await sms.connect();
  return sms;
}

/**
 * The test vector of Vonage's PHP SDK for a signed send (`test/Client/SignatureTest.php`,
 * `testHmacSignature`): its parameters, its secret and the signature of each HMAC method (the
 * PHP SDK answers upper case).
 */
const SEND = {
  secret: '71efab63122f1d179f51c46bac838fb5',
  timestamp: 1540924779,
  signatures: {
    md5: '51CDAFEBB4BBCE9525B195C1617CB8D2',
    sha1: '0162AEC64BC183B2E1256545951FE5639DC98020',
    sha256: '9FEC5EF6D0F2B3D2BB7558B6E4042569823CAB9EA0DD30503472B7B304601975',
    sha512:
      '40BD12B9A4B6000AD1138EEFD24FFE9FBD72AEE13C3FA04B32BB69DBC256AD0A04A463B1A9AF6660D10F6E1E769EE14B9CFF6A635502E93AFCD0BFAB29F38F87',
  },
} as const;

/**
 * The test vector of a signed webhook, the same in Vonage's PHP SDK
 * (`test/Client/SignatureTest.php`, `signatures`) and Node SDK
 * (`packages/sms/__tests__/__dataSets__/signature.ts`): its parameters, its secret and the
 * signature of each method.
 */
const WEBHOOK = {
  secret: 'my_secret_key_for_testing',
  params: {
    'message-timestamp': '2013-11-21 15:27:30',
    messageId: '020000001B0FE827',
    msisdn: '14843472194',
    text: 'Test again',
    timestamp: '1385047698',
    to: '13239877404',
    type: 'text',
  },
  signatures: {
    md5hash: 'd2e7b1dc968737c5998ad624e02f90b7',
    md5: 'DDEBD46008C2D4E93CCE578A332A52D5',
    sha1: '27D0D05C2876C7CB1720DBCDBA4D492E1E55C09A',
    sha256: 'DDB8397C2B90AAC7F3882D306475C9A5058C92322EEF43C92B298B6E0FC0D330',
    sha512:
      'E0D3C650F8C9D1A5C174D10DDDBFB003E561F59B265616208B0487C5D819481CD3C311D59CF6165ECD1139622D5BA3A256C0D763AC4A9AD9144B5A426B94FE82',
  },
} as const;

/** The webhook of the vector as the query of a GET. */
function queryOf(params: Readonly<Record<string, string>>): string {
  return `https://velo.example/dlr?${new URLSearchParams(params).toString()}`;
}

describe('signed requests (sms-12)', () => {
  test("[sms-t992] a signed send carries api_key, timestamp and the sig of the PHP SDK's test vector, for every HMAC method; no Authorization header, no API secret", async () => {
    at(SEND.timestamp);
    for (const [method, signature] of Object.entries(SEND.signatures)) {
      const before = api.requests().length;
      const sms = await connected({
        apiKey: 'fake_api_key',
        signatureSecret: SEND.secret,
        signatureMethod: method as SmsVonageSignatureMethod,
      });
      await sms.send({ from: 'AcmeInc', to: '+14155550100', text: 'Test From Nexmo' });
      const [request] = api.requests().slice(before);
      assert.ok(request !== undefined, method);
      assert.equal(request.headers.authorization, undefined, method);
      testMatch.same(formOf(request), {
        api_key: 'fake_api_key',
        from: 'AcmeInc',
        to: '14155550100',
        text: 'Test From Nexmo',
        type: 'text',
        timestamp: String(SEND.timestamp),
        sig: signature.toLowerCase(),
      });
      assert.ok(!request.text.includes('api_secret'), method);
      smses.$testReset();
    }
  });

  test('[sms-t993] md5hash is the default: the MD5 of the sorted &name=value string with the secret appended, & and = of a value as _ only in the signature', async () => {
    at(1797674400);
    const before = api.requests().length;
    // Both secrets: the request is signed, and the API secret is not sent (status 32).
    const sms = await connected({ ...KEYS, signatureSecret: 'velo-signature-secret' });
    await sms.send({ from: 'Velo', to: '+447700900123', text: 'Rent a=b & ride' });
    const [request] = api.requests().slice(before);
    assert.ok(request !== undefined);
    const form = formOf(request);
    // The string to sign, written out by hand from the rule.
    const signed =
      '&api_key=velo1234&from=Velo&text=Rent a_b _ ride&timestamp=1797674400&to=447700900123&type=text';
    assert.equal(form['sig'], '709cf1ff1c1e4a00170aaddd0a491222');
    assert.equal(
      form['sig'],
      createHash('md5').update(`${signed}velo-signature-secret`).digest('hex'),
    );
    // The text itself goes unchanged.
    assert.equal(form['text'], 'Rent a=b & ride');
    assert.equal(request.headers.authorization, undefined);
    assert.ok(!request.text.includes(KEYS.apiSecret));
    assert.equal(form['api_secret'], undefined);
  });

  test('[sms-t994] a connection needs the API secret or the signature secret; an unknown method stops the connect', async () => {
    attachFetch();
    const signed = SmsVonage.named('signed')
      .configure({ apiKey: KEYS.apiKey, signatureSecret: 'velo-signature-secret' })
      .attach();
    await signed.connect();
    for (const [name, options] of [
      ['none', { apiKey: KEYS.apiKey }],
      ['empty', { apiKey: KEYS.apiKey, apiSecret: '', signatureSecret: '' }],
      ['no-key', { apiKey: '', signatureSecret: 'velo-signature-secret' }],
    ] as const) {
      const sms = SmsVonage.named(name).configure(options).attach();
      assert.equal(
        await testTool.rejectionCodeOf(sms.connect()),
        'leyyo.sms.vonage.missing-credentials',
        name,
      );
    }
    const wrong = SmsVonage.named('wrong')
      .configure({
        apiKey: KEYS.apiKey,
        signatureSecret: 'velo-signature-secret',
        signatureMethod: 'sha3' as SmsVonageSignatureMethod,
      })
      .attach();
    assert.equal(
      await testTool.rejectionCodeOf(wrong.connect()),
      'leyyo.sms.vonage.invalid-signature-method',
    );
  });
});

describe('the config', () => {
  test('[sms-t1018] the config reads SMS_VONAGE_SIGNATURE_SECRET and _METHOD without an API secret; another method is refused', () => {
    vi.stubEnv('SMS_VONAGE_API_KEY', KEYS.apiKey);
    vi.stubEnv('SMS_VONAGE_SIGNATURE_SECRET', 'velo-signature-secret');
    vi.stubEnv('SMS_VONAGE_SIGNATURE_METHOD', 'sha512');
    const sms = SmsVonage.configure(SMS_VONAGE_CONFIG).attach();
    config.load({ sources: [envSource()] });
    const options = sms.$leyyo.options();
    assert.equal(options.signatureSecret, 'velo-signature-secret');
    testMatch.like(options, { apiKey: KEYS.apiKey, signatureMethod: 'sha512' });
    assert.equal(options.apiSecret, undefined);
    config.$testReset();
    smses.$testReset();
    vi.stubEnv('SMS_VONAGE_SIGNATURE_METHOD', 'sha3');
    const other = SmsVonage.configure(SMS_VONAGE_CONFIG).attach();
    const error = testTool.errorOf(() => {
      config.load({ sources: [envSource()] });
      return other.$leyyo.options();
    });
    assert.equal((error as Error).name, 'ConfigLoadError');
  });
});

describe('signed delivery receipts (sms-290)', () => {
  test("[sms-t995] a receipt with the sig of Vonage's SDKs' test vector is accepted for every method: a query, a JSON body, a form body; the case of sig does not count", async () => {
    at(Number(WEBHOOK.params.timestamp) + 60);
    for (const method of SmsVonageSignatureMethodItems) {
      const sms = SmsVonage.named(method)
        .configure({
          apiKey: KEYS.apiKey,
          signatureSecret: WEBHOOK.secret,
          signatureMethod: method,
        })
        .attach();
      const sig = WEBHOOK.signatures[method];
      const params = { ...WEBHOOK.params, sig };
      const wires = [
        { url: queryOf(params), headers: {}, body: '' },
        { url: queryOf({ ...params, sig: sig.toLowerCase() }), headers: {}, body: '' },
        {
          url: 'https://velo.example/dlr',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(params),
        },
        {
          url: 'https://velo.example/dlr',
          headers: { 'content-type': 'application/x-www-form-urlencoded; charset=UTF-8' },
          body: new URLSearchParams(params).toString(),
        },
      ];
      for (const wire of wires) {
        const reports = await sms.report(wire);
        assert.deepEqual(
          reports.map((r) => [r.messageId, r.to, r.at]),
          [['020000001B0FE827', '+14843472194', '2013-11-21T15:27:30.000Z']],
          method,
        );
      }
    }
  });

  test('[sms-t996] a tampered receipt, one without sig, one of another secret or method and a stale one are refused', async () => {
    const sms = SmsVonage.configure({
      apiKey: KEYS.apiKey,
      signatureSecret: WEBHOOK.secret,
      signatureMethod: 'sha256',
    }).attach();
    const sig = WEBHOOK.signatures.sha256;
    const refused = async (params: Readonly<Record<string, unknown>>, reason: string) => {
      const error = await testTool.rejectionOf(
        sms.report({
          url: 'https://velo.example/dlr',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(params),
        }),
      );
      assert.ok(error instanceof SmsReportSignatureError, reason);
      assert.equal(error.params['reason'], reason);
    };
    at(Number(WEBHOOK.params.timestamp));
    await refused({ ...WEBHOOK.params, sig, msisdn: '14843472195' }, 'sig does not match');
    await refused({ ...WEBHOOK.params, sig, status: 'delivered' }, 'sig does not match');
    await refused({ ...WEBHOOK.params, sig: WEBHOOK.signatures.sha512 }, 'sig does not match');
    await refused({ ...WEBHOOK.params, sig: `${sig.slice(0, -1)}F` }, 'sig does not match');
    await refused({ ...WEBHOOK.params }, 'no sig');
    await refused(
      { ...WEBHOOK.params, sig, extra: { a: 1 } },
      'a parameter that cannot be signed (extra)',
    );
    // The same receipt, 5 minutes and a second later, and as long before its time.
    at(Number(WEBHOOK.params.timestamp) + 301);
    await refused({ ...WEBHOOK.params, sig }, 'timestamp is outside 5 minutes');
    at(Number(WEBHOOK.params.timestamp) - 301);
    await refused({ ...WEBHOOK.params, sig }, 'timestamp is outside 5 minutes');
    at(Number(WEBHOOK.params.timestamp) + 299);
    const reports = await sms.report({
      url: queryOf({ ...WEBHOOK.params, sig }),
      headers: {},
      body: '',
    });
    assert.equal(reports.length, 1);
  });

  test('[sms-t997] with the secret of the address too, both are checked; an empty parameter is signed or left out', async () => {
    at(Number(WEBHOOK.params.timestamp));
    const sms = SmsVonage.configure({
      apiKey: KEYS.apiKey,
      signatureSecret: WEBHOOK.secret,
      reportSecret: 's3cret',
    }).attach();
    const params = { ...WEBHOOK.params, sig: WEBHOOK.signatures.md5hash };
    const body = JSON.stringify(params);
    const headers = { 'content-type': 'application/json' };
    // The body is signed alone: the secret of the address is no part of it.
    const reports = await sms.report({
      url: 'https://velo.example/dlr?secret=s3cret',
      headers,
      body,
    });
    assert.equal(reports.length, 1);
    for (const url of ['https://velo.example/dlr?secret=other', 'https://velo.example/dlr']) {
      const error = await testTool.rejectionOf(sms.report({ url, headers, body }));
      assert.ok(error instanceof SmsReportSignatureError, url);
      assert.equal(error.params['reason'], 'the secret of the address does not match');
    }
    // A right secret of the address does not let a wrong signature through.
    const forged = await testTool.rejectionOf(
      sms.report({
        url: 'https://velo.example/dlr?secret=s3cret',
        headers,
        body: JSON.stringify({ ...params, msisdn: '14843472195' }),
      }),
    );
    assert.ok(forged instanceof SmsReportSignatureError);
    assert.equal(forged.params['reason'], 'sig does not match');
    // An empty parameter is left out of the signed string by the Java SDK and signed by the
    // others (as client-ref with nothing after its equals sign); both readings are accepted.
    const only = SmsVonage.named('only')
      .configure({ apiKey: KEYS.apiKey, signatureSecret: WEBHOOK.secret })
      .attach();
    const base =
      '&message-timestamp=2013-11-21 15:27:30&messageId=020000001B0FE827&msisdn=14843472194&text=Test again&timestamp=1385047698&to=13239877404&type=text';
    for (const signed of [base, `&client-ref=${base}`]) {
      const sig = createHash('md5').update(`${signed}${WEBHOOK.secret}`).digest('hex');
      const empty = await only.report({
        url: queryOf({ ...WEBHOOK.params, 'client-ref': '', sig }),
        headers: {},
        body: '',
      });
      assert.equal(empty.length, 1, signed);
    }
  });
});

describe('en texts', () => {
  test('[sms-t998] every value of SmsVonageSignatureMethod has a text', () => {
    const texts = en as Record<string, Record<string, string> | undefined>;
    const values = texts['leyyo.sms.vonage.SmsVonageSignatureMethod'] ?? {};
    for (const value of SmsVonageSignatureMethodItems) {
      assert.equal(typeof values[value], 'string', value);
    }
    testMatch.same(Object.keys(values).sort(), [...SmsVonageSignatureMethodItems].sort());
    testMatch.same(
      [...SmsVonageSignatureMethodItems],
      ['md5hash', 'md5', 'sha1', 'sha256', 'sha512'],
    );
  });
});
