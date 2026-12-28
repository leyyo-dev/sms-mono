<!-- prettier-ignore-start -->
<!-- banner:start -->
```text
 ░███████ ░█████████████  ░███████
░██       ░██   ░██   ░██░██
 ░███████ ░██   ░██   ░██ ░███████
       ░██░██   ░██   ░██       ░██
 ░███████ ░██   ░██   ░██ ░███████

                                                       ░██
                                                       ░██
 ░███████ ░█████████████  ░███████ ░████████  ░███████ ░████████
░██       ░██   ░██   ░██░██       ░██    ░██░██    ░██░██    ░██
 ░███████ ░██   ░██   ░██ ░███████ ░██    ░██░██    ░██░██    ░██
       ░██░██   ░██   ░██       ░██░███   ░██░██    ░██░██    ░██
 ░███████ ░██   ░██   ░██ ░███████ ░██░█████  ░███████ ░██    ░██
                                   ░██
                                   ░██
```
<!-- banner:end -->
<!-- prettier-ignore-end -->

🟩 leyyo
🟩 sms
🟩 smspoh
🟩 myanmar
🟩 asia
🟩 http
🟩 experimental

🟦 typescript

🟥 x-be-component
🟥 x-mr-child

Stability: experimental, no stability promise yet.

# @leyyo/sms-smspoh

The [SMSPoh](https://smspoh.com) (Myanmar) driver of the Leyyo SMS senders: its REST API v3
(`POST /api/rest/send` of `v3.smspoh.com`) through `HttpClient` of `@leyyo/http`, without an SDK, the
API key and the API secret as Basic. It extends `SmsBase` of `@leyyo/sms`, so it has the same `send`,
setup, health check, metrics and errors as every SMS driver. The application attaches an http-client
provider (`@leyyo/http-fetch`, `@leyyo/http-axios`).

```ts
import { FetchProvider } from '@leyyo/http-fetch';
import { SMS_SMSPOH_CONFIG, SmsSmspoh } from '@leyyo/sms-smspoh';

FetchProvider.create().client({ timeoutMs: 30_000 }).attach();
SmsSmspoh.configure(SMS_SMSPOH_CONFIG); // `main`, SMS_SMSPOH_*
```

| Option          | `SMS_SMSPOH_*`    | Default                          | What it is                                                                                                   |
| --------------- | ----------------- | -------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| `apiKey`        | `API_KEY`         | required                         | the API key of an API v3 credential, the username of Basic                                                   |
| `apiSecret`     | `API_SECRET`      | required                         | its API secret, the password of Basic                                                                        |
| `from`          | `FROM`            | none                             | the sender ID of the messages that give none, in its exact case; SMSPoh needs one                            |
| `encryptKey`    | `ENCRYPT_KEY`     | none                             | SMSPoh keeps the texts encrypted with this key (`encrypt`, `encryptKey`)                                     |
| `isTest`        | `IS_TEST`         | off                              | `test`: every message is a test message of SMSPoh                                                            |
| `callbackUrl`   | `CALLBACK_URL`    | the account's                    | `deliveryReceiptUrl` of every message: the address of the delivery reports, with `?secret=<reportSecret>`    |
| `reportSecret`  | `REPORT_SECRET`   | none                             | the secret of the address of the delivery reports (`?secret=`), checked by `report`                          |
| `baseUrl`       | `BASE_URL`        | `https://v3.smspoh.com/api/rest` | the address of the API: a proxy, a test                                                                      |
| `insecure`      | `INSECURE_REASON` | none                             | `{ reason }`: the exception from the transport policy of `@leyyo/core` for an `http://` baseUrl off loopback |
| `callTimeoutMs` | `CALL_TIMEOUT_MS` | 1 minute                         | one send; also the client's limit; `0` for none                                                              |
| `eager`         | `EAGER`           | off                              | open the connection at start, not on its first send; `SMS_EAGER` wins over it                                |

An `http://` `baseUrl` off loopback is refused when the connection is attached, or at start for a
config (`leyyo.core.transport.refused`), not on its first call; `insecure: { reason }`
(`SMS_SMSPOH_INSECURE_REASON`) or the trusted network of the deployment
(`TRANSPORT_TRUSTED_HOSTS`) lets it through; loopback needs neither.

`apiKey`, `apiSecret` and `baseUrl` are sealed; `apiSecret`, `encryptKey`, `callbackUrl` (it holds the
secret) and `reportSecret` secret. A missing or empty key or secret stops the connect
(`leyyo.sms.smspoh.missing-credentials`). Make the credential under "Accounts & Security", "API
Credentials" of the dashboard; one of the older API does not work with v3. With an IP whitelist on the
account, a call from another address fails as an authentication error (401). The client sends no
correlation id and no baggage. `connectTimeoutMs` is not used: opening makes no call.

> Written from the provider's documentation and not tried on a real account yet: send one real
> message before you rely on it.

## How it sends

- **Connect** makes no call. **`ping`** reads the balance (`GET /account/get-balance`), which proves
  the credentials and sends nothing.
- **One recipient per call**, at most 4 at a time (`deliverEach`). SMSPoh also has `/send/bulk`, but
  documents only `to`, `message` and `from` for it, not the reference, the callback address, the
  encryption or the Unicode flag.
- **JSON body**: `to` (E.164 with its `+`, Myanmar and other countries alike), `message`, `from` (a
  number without its `+`), `clientReference` (the `reference`), `unicode: true` for a text the base
  counts as UCS-2 (every Burmese one), and the fields of the options.
- **Encryption**: with `encryptKey` SMSPoh stores the text encrypted, as it advises for one-time codes
  and financial messages; the recipient gets it readable. Keep the key: SMSPoh cannot show the text
  without it.
- **Refused before the call** (`SmsInvalidError` with the `field`):

  | What                                                         | `field`    |
  | ------------------------------------------------------------ | ---------- |
  | no sender                                                    | `from`     |
  | a `template`: the API has no templates                       | `template` |
  | a `sendAt`: the time zone of `scheduledAt` is not documented | `send-at`  |
  | a `validityMs`: the API has no validity                      | `validity` |

- **Dropped**: `tags`.
- **Answer**: the entry of `messages` with the recipient's number. `Accepted`, `Sent`, `Pending`,
  `Delivered` or `Success` with a `messageId` is accepted, `messageCount` its `segments`; `Rejected`,
  `Failed`, `Undelivered`, `Error` and `Expired` are refused, the status as the `reason`. Another
  status, or an answer without the number or an id, fails with `SmsProviderError` (`not-answered`) and
  leaves the recipient `unknown`: its message may have gone, so do not send it again blindly.
- No retries (`docs/design.md`).

SMSPoh's Verify API (one-time codes) is not used.

## Delivery reports

`report` reads the reports SMSPoh posts to `callbackUrl`, or to the default address of the account's
settings. SMSPoh signs none, so give it the address with a secret,
`https://<host>/<path>?secret=<reportSecret>`, compared in constant time.

It is a **POST**. SMSPoh calls the fields "POST fields" but shows them in the address, so the driver
reads both, a field of the body (a form or JSON) first. The example adds them after a `?`, so a second
`?` in the address is read as `&` (write one of the secret itself as `%3F`).

One report per call: `messageId` is the one of the send, `to` the number, `at` is `updatedAt`, which is
in GMT+6:30. A report without a `messageId` gives none. `clientReference` and `finishedAt` are not
passed on.

| `status`                            | Status      |
| ----------------------------------- | ----------- |
| `Accepted`                          | `queued`    |
| `Sent`, `Pending` (at the operator) | `sent`      |
| `Delivered`, `Success`              | `delivered` |
| `Failed`, `Undelivered`, `Error`    | `failed`    |
| `Rejected`                          | `rejected`  |
| `Expired`                           | `expired`   |
| `?`, another                        | `unknown`   |

`Success` is not in SMSPoh's table of statuses, but its examples show it, for a message with a
`finishedAt` ("the finished time of the message delivery"), so it is read as delivered. The
`providerStatus` keeps the word.

## Errors

SMSPoh documents one error (401) and no codes: `code` is `0` in it. So the class comes from the status
(`classOfStatus` of the base), of the answer, or of the `status` in the body of an error in a 2xx:

| SMSPoh                                                        | Error                    |
| ------------------------------------------------------------- | ------------------------ |
| 401 (credentials, or an address that is not whitelisted), 403 | `SmsAuthenticationError` |
| 400, another 4xx; a recipient refused by its status           | `SmsRejectedError`       |
| 429                                                           | `SmsQuotaError`          |
| 502, 503; not reached                                         | `SmsUnavailableError`    |
| 408, 504; the client's or the call's time limit               | `SmsTimeoutError`        |
| another 5xx; an answer that is not the documented one         | `SmsProviderError`       |

What an account without balance, a wrong number or an unknown sender ID gets is not documented; with a
400 they all look like refused recipients, so watch the balance in the dashboard. The body of the
answer is in the sensitive params of the error, not when `encryptKey` is set, as SMSPoh repeats the
key in its answer.

Relied on: the
[RESTful API specification v3](https://smspoh.com/developers/restful-sms-api-specification) and
[its HTTP query variant](https://smspoh.com/developers/send-http-query), read 2026-12-28. Left open by
them, and how the driver reads it:

- `scheduledAt` is a MySQL date and time without a time zone; only the times of the reports are said to
  be GMT+6:30. So a send time is refused, never guessed.
- The form of a numeric sender ID: digits, without `+`.
- The longest text, the most recipients and a limit of requests: none is given, so none is set.
- What a test message (`test`) does, besides `"test": true` in the answer.

## Tests

`smsSuite` and the driver's own checks run against a fake of the REST API on a local HTTP server
(`vitestKit.useHttpServer` of `@leyyo/test`) through `@leyyo/http-fetch`; no test reaches the
network. The Myanmar numbers of the tests (`+959 0000000xx`) are made up.

`test/live.test.ts` sends one real SMS when these are set, and is skipped otherwise; it prints no
value:

```sh
SMS_SMSPOH_API_KEY=<the API key> \
SMS_SMSPOH_API_SECRET=<the API secret> \
SMS_SMSPOH_FROM=<the sender ID> \
SMS_SMSPOH_TEST_TO=<the recipient, E.164> \
npx vitest run test/live.test.ts
```
