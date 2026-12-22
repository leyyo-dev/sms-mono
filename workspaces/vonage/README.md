<!-- prettier-ignore-start -->
<!-- banner:start -->
```text
 ░███████ ░█████████████  ░███████
░██       ░██   ░██   ░██░██
 ░███████ ░██   ░██   ░██ ░███████
       ░██░██   ░██   ░██       ░██
 ░███████ ░██   ░██   ░██ ░███████

░██    ░██ ░███████ ░████████  ░██████  ░████████ ░███████
░██    ░██░██    ░██░██    ░██      ░██░██    ░██░██    ░██
 ░██  ░██ ░██    ░██░██    ░██ ░███████░██    ░██░█████████
  ░██░██  ░██    ░██░██    ░██░██   ░██░██   ░███░██
   ░███    ░███████ ░██    ░██ ░█████░██░█████░██ ░███████
                                              ░██
                                        ░███████
```
<!-- banner:end -->
<!-- prettier-ignore-end -->

🟩 leyyo
🟩 sms
🟩 verification
🟩 vonage
🟩 http
🟩 experimental

🟦 typescript

🟥 x-be-component
🟥 x-mr-child

Stability: experimental, no stability promise yet.

# @leyyo/sms-vonage

The [Vonage](https://www.vonage.com) driver of the Leyyo SMS senders: `POST /sms/json` of its SMS
API through `HttpClient` of `@leyyo/http`, without Vonage's SDK. It extends `SmsBase` of
`@leyyo/sms`, so it has the same `send`, setup, health check, metrics and errors as every SMS
driver. The application attaches an http-client provider (`@leyyo/http-fetch`,
`@leyyo/http-axios`).

```ts
import { FetchProvider } from '@leyyo/http-fetch';
import { SMS_VONAGE_CONFIG, SmsVonage } from '@leyyo/sms-vonage';

FetchProvider.create().client({ timeoutMs: 30_000 }).attach();
SmsVonage.configure(SMS_VONAGE_CONFIG); // `main`, SMS_VONAGE_*
```

| Option            | `SMS_VONAGE_*`      | Default                            | What it is                                                                                                     |
| ----------------- | ------------------- | ---------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| `apiKey`          | `API_KEY`           | required                           | the API key of the account, the user of Basic                                                                  |
| `apiSecret`       | `API_SECRET`        | required without `signatureSecret` | the API secret, the password of Basic; never sent when the requests are signed                                 |
| `signatureSecret` | `SIGNATURE_SECRET`  | none                               | the signature secret of the account: signs every send and verifies the `sig` of the delivery receipts          |
| `signatureMethod` | `SIGNATURE_METHOD`  | `md5hash`                          | the signature method of the account: `md5hash`, `md5`, `sha1`, `sha256`, `sha512` (`SmsVonageSignatureMethod`) |
| `reportSecret`    | `REPORT_SECRET`     | none                               | the secret of the address of the delivery receipts (`?secret=`), for an account without signed receipts        |
| `callback`        | `CALLBACK`          | the dashboard's webhook            | where Vonage posts the delivery receipts (`callback`)                                                          |
| `statusReportReq` | `STATUS_REPORT_REQ` | Vonage's (`true`)                  | whether Vonage sends delivery receipts (`status-report-req`)                                                   |
| `messageClass`    | `MESSAGE_CLASS`     | none                               | the data coding scheme, 0 (flash) to 3 (`message-class`)                                                       |
| `accountRef`      | `ACCOUNT_REF`       | none                               | the sub-account the messages are billed to (`account-ref`)                                                     |
| `entityId`        | `ENTITY_ID`         | none                               | the regulatory entity id, e.g. India's DLT (`entity-id`)                                                       |
| `contentId`       | `CONTENT_ID`        | none                               | the regulatory content id, e.g. India's DLT (`content-id`)                                                     |
| `baseUrl`         | `BASE_URL`          | `https://rest.nexmo.com`           | the address of the API (a proxy, a test)                                                                       |
| `insecure`        | `INSECURE_REASON`   | none                               | `{ reason }`: the exception from the transport policy of `@leyyo/core` for an `http://` baseUrl off loopback   |
| `from`            | `FROM`              | none                               | the sender of the messages that give none                                                                      |
| `callTimeoutMs`   | `CALL_TIMEOUT_MS`   | 1 minute                           | one send; also the client's limit; `0` for none                                                                |
| `eager`           | `EAGER`             | off                                | open the connection at start, not on its first send; `SMS_EAGER` wins over it                                  |

Since 2026-12-02 (common-1660) an `http://` `baseUrl` off loopback is refused when the connection is attached, or at start for a config (`leyyo.core.transport.refused`), not on its first call; `insecure: { reason }` (`SMS_VONAGE_INSECURE_REASON`) or the trusted network of the deployment (`TRANSPORT_TRUSTED_HOSTS`) lets it through; loopback needs neither.

`apiKey`, `apiSecret`, `signatureSecret`, `accountRef`, `entityId` and `baseUrl` are sealed. A
connection needs the key and one of the two secrets: an empty key, or neither `apiSecret` nor
`signatureSecret`, stops the connect (`leyyo.sms.vonage.missing-credentials`), as do a
`signatureMethod` Vonage does not have (`leyyo.sms.vonage.invalid-signature-method`) and a
`messageClass` outside 0 to 3 (`leyyo.sms.vonage.invalid-message-class`). The client sends no correlation id and no baggage.
`connectTimeoutMs` is not used: opening makes no call.

## Why the SMS API

Vonage has two ways to send an SMS: the SMS API (`rest.nexmo.com/sms/json`) and the newer
Messages API (`api.nexmo.com/v1/messages`, SMS beside MMS, RCS and WhatsApp). Vonage recommends
the Messages API for new integrations and keeps supporting the SMS API; it is not deprecated
(read 2026-11-21). The driver takes the SMS API because it answers what the Messages API does not:
the parts of a message (`message-count`, an id per part) and a status per part in the answer, with
`message-class` and `account-ref`; and it needs no Vonage Application, only the key and secret.

## How it sends

- **Connect** makes no call, and `ping` only checks that the connection is open.
- **Authentication**: Basic of the API key and secret, in the `Authorization` header. The key and
  secret are never sent in the body or the query (Vonage deprecates query authentication; sms-t324).
  With a `signatureSecret` the request is signed instead; see "Signed requests".
- **One recipient per call**: `to` is one number, so a message to several goes as several calls,
  four at a time (`deliverEach` of the base). A number Vonage refuses (barred, deactivated, an
  unknown prefix) is a refused result with its error class as `reason`; any other error (a wrong
  key, no credit) stops the send; when every number is refused the first error is thrown.
- **Form** (`application/x-www-form-urlencoded`): `from` (the message's or the connection's sender;
  a phone number without `+`), `to` (without `+`), `text`, `type` (`unicode` when the text needs
  UCS-2, else `text`), `ttl` (`validityMs`), `client-ref` (`reference`), `callback`,
  `status-report-req`, `message-class`, `account-ref`, `entity-id`, `content-id`. A field with an
  empty value is not sent.
- **Refused before the call** (`SmsInvalidError` with the `field`):

  | What                                                               | `field`    |
  | ------------------------------------------------------------------ | ---------- |
  | no sender: Vonage has no default one                               | `from`     |
  | a `template`: the SMS API has none                                 | `template` |
  | a `sendAt`: the SMS API sends at once                              | `send-at`  |
  | a `validityMs` under 20 seconds or over 7 days (`ttl`'s range, ms) | `validity` |

- **Dropped**: `tags`; a `reference` over 100 characters (the length of `client-ref`).
- **Answer**: always HTTP 200, with `message-count` and one entry per part. Every part with status
  `"0"`: the `message-id` of the first part is the recipient's `messageId` and `message-count` its
  `segments`. A non-zero status of any part fails that recipient with the class below.
- No retries (`docs/design.md`).

## Signed requests

An account may sign its requests in place of sending its API secret, and Vonage's support can make
that mandatory. Give the signature secret of the dashboard (API settings) and the method chosen
there:

```ts
SmsVonage.configure({
  apiKey: 'velo1234',
  signatureSecret: '<the signature secret>',
  signatureMethod: 'sha256', // the dashboard's method; `md5hash` when missing
});
```

With a `signatureSecret` every send is signed: the form carries `api_key`, `timestamp` (UNIX
seconds) and `sig`; there is no `Authorization` header and the API secret is never sent, also when
`apiSecret` is given (the API refuses a signed request with it: status 32). A wrong signature is
status 14, `SmsAuthenticationError`.

The signature (`sig`), settled 2026-12-19 from Vonage's guide and the code of its SDKs:

1. Take every parameter sent, `api_key` and `timestamp` included, without `sig`.
2. Sort them by name.
3. Join each as `&name=value`, the leading `&` kept; in the values every `&` and `=` becomes `_`
   (only for the signature: the form sends the values unchanged). The values are plain text, not
   URL-encoded, in UTF-8.
4. `md5hash`: the MD5 of that string with the signature secret appended. `md5`, `sha1`, `sha256`,
   `sha512`: the HMAC of that string keyed with the signature secret.
5. The digest as hex. The driver sends lower case and compares without the case.

Where the sources differ:

| Point                           | Guide                                | PHP         | Python      | Java                                  | Node                                                                                                                                                           | The driver                                             |
| ------------------------------- | ------------------------------------ | ----------- | ----------- | ------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------ |
| the string to sign              | `&name=value` joined, values cleaned | the same    | the same    | the same                              | `SMS.verifySignature` the same; `Auth.createSignatureHash` signs the URL-encoded query with every `&` and `=` replaced, the separators too, and no leading `&` | the guide's (three SDKs and Node's verification agree) |
| hex case of an HMAC             | not said                             | upper       | lower       | lower                                 | lower                                                                                                                                                          | lower; any case accepted                               |
| a parameter with an empty value | not said                             | signed      | signed      | left out (a request, a query, a form) | signed                                                                                                                                                         | never sends one; accepts both in a receipt             |
| age of `timestamp`              | not said                             | not checked | not checked | 5 minutes either way                  | not checked                                                                                                                                                    | 5 minutes either way (receipts)                        |

The test vectors of the PHP SDK (a signed send, the four HMAC methods) and of the PHP and Node SDKs
(a signed webhook, the five methods) are the driver's tests (sms-t992, sms-t995).

## Delivery reports

`report` reads the delivery receipts of the SMS API: a JSON body, a form body
(`application/x-www-form-urlencoded`) or the query of a GET. `msisdn` is the recipient; `accepted`
and `buffered` are `sent`; a non-zero `err-code` is the reason; `message-timestamp` (UTC) is `at`.
A receipt is verified in one of two ways:

- **Signed receipts** (`signatureSecret`): Vonage signs the webhooks of an account (delivery
  receipts and inbound messages) once its support has turned that on. `report` then verifies `sig`
  over the other parameters of the receipt (`timestamp` and, when present, `nonce` among them) with
  the routine of "Signed requests", in constant time, and refuses a `timestamp` more than 5 minutes
  from now. For a body the parameters of the body are signed; those of the query of the address
  are also tried with them (the guide's Node example merges the two).
- **The secret of the address** (`reportSecret`), for an account without signed receipts: give
  Vonage the callback address with `?secret=<reportSecret>` (`SMS_VONAGE_REPORT_SECRET`).

With both set, both are checked. With neither, `report` is a developer error
(`leyyo.sms.report.no-secret`). A receipt that fails is refused with `SmsReportSignatureError`
(401) and its `reason`: `no sig`, `sig does not match`, `timestamp is outside 5 minutes`,
`a parameter that cannot be signed (<name>)` (a JSON value that is no text, number or boolean),
`the secret of the address does not match`.

Not settled by the documents (read 2026-12-19), so to check on an account with signed webhooks:
whether a query parameter of the callback address itself (`secret`) is part of what Vonage signs
for a GET receipt (the driver signs every parameter of the query, as the SDKs do), and the
delivery receipt schema of the API reference lists neither `sig`, `timestamp` nor `nonce` (the
inbound message schema lists `timestamp` and `nonce`).

## Errors

The `status` of the answer first, then the HTTP status (`classOfStatus` of the base):

| Vonage `status`                                                                                                                                                                  | Error                    |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------ |
| 4 (invalid credentials), 8 (account suspended), 11 (not enabled for HTTP), 14 (signature), 15 (sender not allowed), 29 (demo account, destination not whitelisted), 32; 401, 403 | `SmsAuthenticationError` |
| 6 (unknown number prefix), 33 (number deactivated)                                                                                                                               | `SmsInvalidNumberError`  |
| 2 (missing parameter), 3 (invalid parameter), 7 (number barred), 12 (too long), 17 (blocked), 22 (network code), 23 (callback); another 4xx                                      | `SmsRejectedError`       |
| 1 (throttled), 9 (no credit), 10 (too many connections); 429                                                                                                                     | `SmsQuotaError`          |
| 502, 503; Vonage not reached                                                                                                                                                     | `SmsUnavailableError`    |
| 408, 504; the client's or the call's time limit                                                                                                                                  | `SmsTimeoutError`        |
| 5 (internal error), another status; another 5xx; an answer without a `message-id`                                                                                                | `SmsProviderError`       |

Relied on: [the SMS API reference](https://developer.vonage.com/en/api/sms) (`POST /sms/json`,
Basic authentication, `from`, `to` of 7 to 15 digits, `type`, `ttl` of 20,000 to 604,800,000 ms,
`client-ref` up to 100 characters, `callback`, `status-report-req`, `message-class` 0 to 3,
`account-ref`, `entity-id`, `content-id`, the answer and the error codes),
and
[the migration to the Messages API](https://developer.vonage.com/en/messages/guides/sms-migration-to-messages)
(the SMS API stays supported), read 2026-11-21.

For signed requests and receipts, read 2026-12-19:

- [Signing messages](https://developer.vonage.com/en/getting-started/concepts/signing-messages)
  ("Use signatures when sending messages", "Validate the signature on incoming messages",
  "Manually generate a signature").
- [The SMS API reference](https://developer.vonage.com/en/api/sms) and its
  [OpenAPI file](https://developer.vonage.com/api/v1/developer/api/file/sms?format=yml) (1.5.2):
  `api_key` ("only required if setting `sig`"), `sig` ("do not set an `Authorization` header when
  using `sig`"), `timestamp`, the statuses 14 and 32, `timestamp` and `nonce` of a webhook.
- Vonage's SDKs: PHP
  [`src/Client/Signature.php`](https://github.com/Vonage/vonage-php-sdk-core/blob/main/src/Client/Signature.php),
  [`SignatureBodyFormHandler.php`](https://github.com/Vonage/vonage-php-sdk-core/blob/main/src/Client/Credentials/Handler/SignatureBodyFormHandler.php)
  and [`test/Client/SignatureTest.php`](https://github.com/Vonage/vonage-php-sdk-core/blob/main/test/Client/SignatureTest.php);
  Python [`vonage_http_client/auth.py`](https://github.com/Vonage/vonage-python-sdk/blob/main/http_client/src/vonage_http_client/auth.py);
  Java [`RequestSigning.java`](https://github.com/Vonage/vonage-java-sdk/blob/main/src/main/java/com/vonage/client/auth/RequestSigning.java);
  Node [`packages/auth/lib/auth.ts`](https://github.com/Vonage/vonage-node-sdk/blob/main/packages/auth/lib/auth.ts),
  [`packages/sms/lib/sms.ts`](https://github.com/Vonage/vonage-node-sdk/blob/main/packages/sms/lib/sms.ts)
  and [its test vectors](https://github.com/Vonage/vonage-node-sdk/blob/main/packages/sms/__tests__/__dataSets__/signature.ts).

## Verification

`SmsVerifyVonage` (the `@leyyo/sms-vonage/verify` entry) is the Vonage driver of the verification
connections of `@leyyo/sms/verify`: Vonage Verify makes the one-time code, sends it, keeps it and
checks it; the application never sees it. It calls the **Verify API v2**
(`POST /v2/verify`, `POST /v2/verify/{request_id}`) through `HttpClient` of `@leyyo/http`, without
the SDK, with Basic authentication of the API key and secret. It extends `SmsVerifyBase`, so it has
the same `sendCode`, `checkCode`, setup, health check, metrics and errors as every verification
driver; `SmsVerifyHost` (it joins the application when `@leyyo/sms/verify` is imported) reads its
config at start and opens it on its first call.

```ts
import { FetchProvider } from '@leyyo/http-fetch';
import { smsVerifies } from '@leyyo/sms/verify';
import { SMS_VERIFY_VONAGE_CONFIG, SmsVerifyVonage } from '@leyyo/sms-vonage/verify';

FetchProvider.create().client({ timeoutMs: 30_000 }).attach();
SmsVerifyVonage.configure(SMS_VERIFY_VONAGE_CONFIG).attach(); // `main`, SMS_VERIFY_VONAGE_*

const verify = smsVerifies.get(); // or `@InjectSmsVerify() accessor verify!: SmsVerifyBase`
const { verificationId } = await verify.sendCode({ to: '+44 7700 900123' }); // or channel: 'voice'
const { isApproved, status } = await verify.checkCode({ verificationId, code: '1234' });
```

| Option             | `SMS_VERIFY_VONAGE_*` | Default                 | What it is                                                                                                   |
| ------------------ | --------------------- | ----------------------- | ------------------------------------------------------------------------------------------------------------ |
| `apiKey`           | `API_KEY`             | required                | the API key of the account, the user of Basic                                                                |
| `apiSecret`        | `API_SECRET`          | required                | the API secret of the account, the password of Basic                                                         |
| `brand`            | `BRAND`               | required                | `brand`: who sends the code, written into the message; 1 to 18 characters, none of `/ { } : $`               |
| `codeLength`       | `CODE_LENGTH`         | Vonage's (4)            | `code_length`: the digits of a code, 4 to 10                                                                 |
| `channelTimeoutMs` | `CHANNEL_TIMEOUT_MS`  | Vonage's (3 minutes)    | `channel_timeout`, sent in whole seconds: how long Vonage waits for the code, 15 seconds to 15 minutes       |
| `templateId`       | `TEMPLATE_ID`         | Vonage's text           | `template_id`: a custom template of the account; sent with the `sms` channel only                            |
| `from`             | `FROM`                | the brand               | `from` of an `sms` step: a sender id (up to 11 characters) or a number (`+` removed)                         |
| `emailFrom`        | `EMAIL_FROM`          | Vonage's                | `from` of an `email` step                                                                                    |
| `entityId`         | `ENTITY_ID`           | none                    | `entity_id` of an `sms` step (India's DLT)                                                                   |
| `contentId`        | `CONTENT_ID`          | none                    | `content_id` of an `sms` step (India's DLT)                                                                  |
| `baseUrl`          | `BASE_URL`            | `https://api.nexmo.com` | the address of the API                                                                                       |
| `insecure`         | `INSECURE_REASON`     | none                    | `{ reason }`: the exception from the transport policy of `@leyyo/core` for an `http://` baseUrl off loopback |
| `callTimeoutMs`    | `CALL_TIMEOUT_MS`     | 1 minute                | one call; also the client's limit; `0` for none                                                              |
| `eager`            | `EAGER`               | off                     | open the connection at start, not on its first call; `SMS_VERIFY_EAGER` wins over it                         |

`apiKey`, `apiSecret`, `entityId` and `baseUrl` are sealed. A connection named other than `main`
reads `SMS_VERIFY_VONAGE_<NAME>_*`. Without the key or the secret the connect stops
(`leyyo.sms.vonage.verify-missing-credentials`), as it does with a wrong brand
(`verify-invalid-brand`), code length (`verify-invalid-code-length`) or channel timeout
(`verify-invalid-channel-timeout`). An `http://` `baseUrl` off loopback is refused when the
connection is attached (`leyyo.core.transport.refused`) unless it has `insecure: { reason }`.

### Why Verify v2, with Basic

Vonage's reference marks the Verify API v1 (`/verify/json`, `/verify/check/json`) "Deprecated";
v2 is the current one. Its OpenAPI file gives two schemes for every call the driver makes,
`basicAuth` ("HTTP auth can be used for synchronous calls, for asynchronous calls and call backs
use JWT authentication") and `bearerAuth` (a JWT of a Vonage application). Sending and checking a
code are synchronous calls, so the driver uses Basic of the key and secret the SMS driver already
has; a JWT would need a private key and a signing library. What needs a JWT is not built (below).

### How it verifies

- **Connect** makes no call, and `ping` only checks that the connection is open (the API has no
  free read).
- **`sendCode`** posts `{ brand, workflow: [step] }`: a workflow of the one step of the request's
  channel. `sms`: `{ channel, to, from, entity_id, content_id }`; `voice`: `{ channel, to }`;
  `email`: `{ channel, to, from }` (`to` an e-mail address). Numbers go without `+`. `locale` goes
  in lower case (`en-GB` as `en-gb`); Vonage picks one from the number's prefix without it and
  answers `422` for one it does not support. `code_length`, `channel_timeout` and `template_id`
  follow when the options give them. The answer `202 { request_id }` is the `verificationId`.
- **`checkCode`** posts `{ code }` to `/v2/verify/{request_id}`:

  | Vonage answers                                                      | `status`                 |
  | ------------------------------------------------------------------- | ------------------------ |
  | `200`                                                               | `approved`               |
  | `400` (`invalid-code`: the code does not match; three tries in all) | `pending`                |
  | `410` (too many wrong codes, the workflow is over)                  | `failed`                 |
  | `404` (no such request, or it was verified, cancelled or ran out)   | `SmsVerifyNotFoundError` |

  `expired` is never answered: Vonage has no answer of its own for a code whose time ran out; the
  request is no longer found. A wrong code never throws.

- **Channels**: `sms`, `voice`, `email`.
- No retries: a call that failed may have sent a code.

### Errors of a verification

The code of a problem answer (what follows `#` in its `type`) first, then the status
(`classOfStatus` of the base); the code is the `reason` of the error.

| Vonage answers                                                                        | Error                          |
| ------------------------------------------------------------------------------------- | ------------------------------ |
| `unauthorized`; 401, 403                                                              | `SmsVerifyAuthenticationError` |
| `low-balance` (402), `throttled` (429), `concurrent` (409: one verification a number) | `SmsVerifyQuotaError`          |
| `invalid-params` (422), `no-code` (409: the step takes no code); another 4xx          | `SmsVerifyRejectedError`       |
| `request-not-found`, `not-found`; 404                                                 | `SmsVerifyNotFoundError`       |
| 502, 503; Vonage not reached                                                          | `SmsVerifyUnavailableError`    |
| 408, 504; the client's or the call's time limit                                       | `SmsVerifyTimeoutError`        |
| `internal-error`; another 5xx; a `202` without a `request_id`                         | `SmsVerifyProviderError`       |

### Not built

- The channels `whatsapp`, `rcs` and `silent_auth`, a workflow of several steps (a fallback from
  SMS to a call), `POST /{request_id}/next_workflow` and cancelling (`DELETE /{request_id}`).
- The request fields `client_ref`, `fraud_check`, `app_hash`, `reuse_code` and a custom `code`.
- The templates and template fragments API; a template is made in Vonage's dashboard or API and
  given as `templateId`.
- JWT authentication and the event and summary webhooks, which need it.
- The Verify API v1.

Relied on, read 2026-12-19:
[the Verify API v2 reference](https://developer.vonage.com/en/api/verify.v2) and its
[OpenAPI file](https://developer.vonage.com/api/v1/developer/api/file/verify.v2) (2.1.1: the
request, `202 { request_id }`, the check and its 200, 400, 401, 402, 404, 409, 410, 429 and 500,
the `basicAuth` and `bearerAuth` schemes, the channel schemas),
[the Verify v2 error codes](https://developer.vonage.com/en/api-errors/verify-v2),
[the languages of Verify](https://developer.vonage.com/en/verify/guides/verify-v2-languages),
[the Verify v1 OpenAPI file](https://developer.vonage.com/api/v1/developer/api/file/verify)
(1.2.4, "Deprecated"), and Vonage's SDKs: Java
[`Verify2Client.java`](https://github.com/Vonage/vonage-java-sdk/blob/main/src/main/java/com/vonage/client/verify2/Verify2Client.java)
(JWT or the API key and secret; 400 and 410 as "the code is invalid", 404 "not found or it has
been verified already", 409 "the current workflow step does not support a code") and Node
[`packages/verify2`](https://github.com/Vonage/vonage-node-sdk/tree/3.x/packages/verify2).

## Tests

`smsSuite` and the driver's own checks run against a fake of the SMS API on a local HTTP server
(`vitestKit.useHttpServer` of `@leyyo/test`) through `@leyyo/http-fetch`; no test reaches the
network.

`test/live.test.ts` sends one real SMS when these are set, and is skipped otherwise; it prints no
value:

```sh
SMS_VONAGE_API_KEY=<API key> \
SMS_VONAGE_API_SECRET=<API secret> \
SMS_VONAGE_FROM=<a Vonage number or sender id of the account> \
SMS_VONAGE_TEST_TO=<the recipient, E.164> \
npx vitest run test/live.test.ts
```

For a signed send give `SMS_VONAGE_SIGNATURE_SECRET` (and `SMS_VONAGE_SIGNATURE_METHOD` unless the
account uses `md5hash`) in place of `SMS_VONAGE_API_SECRET`. A signed send against Vonage itself
has not been run yet (no account with a signature secret at hand, 2026-12-19); the signature is
checked against the test vectors of Vonage's SDKs.

The verification driver runs `smsVerifySuite` of `@leyyo/sms-testing` and its own checks
(`test/verify-suite.test.ts`, `test/verify.test.ts`) against a fake of the Verify API v2 on a local HTTP
server (`test/fake-verify-api.ts`); it has no live test yet.
