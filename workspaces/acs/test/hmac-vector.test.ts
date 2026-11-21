import { describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { azureHmacSigner } from '@leyyo/http-signers';

// A fixed vector of the HMAC-SHA256 signature of `POST /sms`, taken from the Azure SDK the driver
// dropped: `createCommunicationAccessKeyCredentialPolicy` of @azure/communication-common 2.5.0
// (with @azure/core-rest-pipeline), run on 2026-11-22 with the request, the key and the time
// below (the clock fixed at 2025-11-21T12:00:00Z). azureHmacSigner of @leyyo/http-signers must
// give the identical headers.

/** The access key of the vector, base64 as the portal shows it. */
const ACCESS_KEY = Buffer.from('velo-access-key-of-the-tests').toString('base64');

/** The body of the request, as the SDK and `HttpClient` send it. */
const BODY = '{"from":"+18005550100","smsRecipients":[{"to":"+12025550142"}],"message":"Hi"}';

/** The headers the Azure SDK gave for the request. */
const SDK_HEADERS = {
  'x-ms-date': 'Fri, 21 Nov 2025 12:00:00 GMT',
  'x-ms-content-sha256': '15nCPTb/J1mHlhCojbUiOVg1C0AeOpmu1Vcg79CVXfw=',
  authorization:
    'HMAC-SHA256 SignedHeaders=x-ms-date;host;x-ms-content-sha256&Signature=jR9bCtkdXBlIAaoW8vdAosS0ujKo4gVB4MJEw7ckM1I=',
};

describe('[5.1] the HMAC-SHA256 signature', () => {
  test('[5.1.1] azureHmacSigner gives the headers of the Azure SDK', async () => {
    const signer = azureHmacSigner({
      accessKey: ACCESS_KEY,
      now: () => Date.UTC(2025, 10, 21, 12, 0, 0),
    });
    const headers = await signer({
      method: 'POST',
      url: 'https://velo.communication.azure.com/sms?api-version=2026-01-23',
      headers: { 'Content-Type': 'application/json' },
      body: new TextEncoder().encode(BODY),
      isStreamBody: false,
    });
    const lower = Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v]));
    assert.equal(lower['x-ms-date'], SDK_HEADERS['x-ms-date']);
    assert.equal(lower['x-ms-content-sha256'], SDK_HEADERS['x-ms-content-sha256']);
    assert.equal(lower['authorization'], SDK_HEADERS.authorization);
  });
});
