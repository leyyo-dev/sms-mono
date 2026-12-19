<!-- prettier-ignore-start -->
<!-- banner:start -->
```text
 ░███████ ░█████████████  ░███████
░██       ░██   ░██   ░██░██
 ░███████ ░██   ░██   ░██ ░███████
       ░██░██   ░██   ░██       ░██
 ░███████ ░██   ░██   ░██ ░███████

                                             ░██          ░██                 ░██
                                             ░██          ░██                 ░██
 ░███████ ░█████████████  ░███████  ░████████░██ ░███████ ░████████  ░██████  ░██
░██       ░██   ░██   ░██░██       ░██    ░██░██░██    ░██░██    ░██      ░██ ░██
 ░███████ ░██   ░██   ░██ ░███████ ░██    ░██░██░██    ░██░██    ░██ ░███████ ░██
       ░██░██   ░██   ░██       ░██░██   ░███░██░██    ░██░███   ░██░██   ░██ ░██
 ░███████ ░██   ░██   ░██ ░███████  ░█████░██░██ ░███████ ░██░█████  ░█████░██░██
                                          ░██
                                    ░███████
```
<!-- banner:end -->
<!-- prettier-ignore-end -->

🟩 leyyo
🟩 sms
🟩 smsglobal
🟩 australia
🟩 asia-pacific
🟩 http
🟩 experimental

🟦 typescript

🟥 x-be-component
🟥 x-mr-child

Stability: experimental, no stability promise yet.

# @leyyo/sms-smsglobal

The [SMSGlobal](https://www.smsglobal.com/) driver of the Leyyo SMS senders: `POST /v2/sms` of
SMSGlobal's REST API through `HttpClient` of `@leyyo/http`, without SMSGlobal's SDKs. It extends
`SmsBase` of `@leyyo/sms`, so it has the same `send`, setup, health check, metrics and errors as
every SMS driver. The application attaches an http-client provider (`@leyyo/http-fetch`,
`@leyyo/http-axios`).

```ts
import { FetchProvider } from '@leyyo/http-fetch';
import { SMS_SMSGLOBAL_CONFIG, SmsSmsglobal } from '@leyyo/sms-smsglobal';

FetchProvider.create().client({ timeoutMs: 30_000 }).attach();
SmsSmsglobal.configure(SMS_SMSGLOBAL_CONFIG); // `main`, SMS_SMSGLOBAL_*
```

| Option          | `SMS_SMSGLOBAL_*` | Default                     | What it is                                                                                                   |
| --------------- | ----------------- | --------------------------- | ------------------------------------------------------------------------------------------------------------ |
| `apiKey`        | `API_KEY`         | required                    | the API key made in MXT: `id` of the `Authorization` header                                                  |
| `apiSecret`     | `API_SECRET`      | required                    | the API secret: keys the HMAC-SHA256 of every request, never sent                                            |
| `baseUrl`       | `BASE_URL`        | `https://api.smsglobal.com` | the address of the API (a proxy, a test)                                                                     |
| `insecure`      | `INSECURE_REASON` | none                        | `{ reason }`: the exception from the transport policy of `@leyyo/core` for an `http://` baseUrl off loopback |
| `notifyUrl`     | `NOTIFY_URL`      | none                        | `notifyUrl` of every message: where SMSGlobal posts the status updates, with `?secret=<reportSecret>`        |
| `reportSecret`  | `REPORT_SECRET`   | none                        | the secret of the `notifyUrl`, checked by `report`                                                           |
| `from`          | `FROM`            | none                        | the sender (`origin`) of the messages that give none; the account's default when missing                     |
| `callTimeoutMs` | `CALL_TIMEOUT_MS` | 1 minute                    | one send; also the client's limit; `0` for none                                                              |
| `eager`         | `EAGER`           | off                         | open the connection at start, not on its first send; `SMS_EAGER` wins over it                                |

An `http://` `baseUrl` off loopback is refused when the connection is attached, or at start for a
config (`leyyo.core.transport.refused`); `insecure: { reason }` (`SMS_SMSGLOBAL_INSECURE_REASON`)
or the trusted network of the deployment (`TRANSPORT_TRUSTED_HOSTS`) lets it through; loopback
needs neither.

The key, the secret, `baseUrl` and `notifyUrl` are sealed; the secret, the `notifyUrl` (it carries
the report secret) and the report secret are secrets. Without the key and the secret the connect
stops (`leyyo.sms.smsglobal.missing-credentials`). The client sends no correlation id and no
baggage. `connectTimeoutMs` is not used.

## Authentication

Make an API key in MXT (Tools, API keys): it gives the key and the secret. The driver signs every
request through the client's `signer` with SMSGlobal's MAC scheme:

```text
Authorization: MAC id="<apiKey>", ts="<unix seconds>", nonce="<32 hex characters>", mac="<base64>"
```

`mac` is the base64 HMAC-SHA256, keyed by the API secret, of the timestamp, the nonce, the method,
the URI (path and query), the host, the port (`443` for `https`) and an empty extra, each followed
by a line feed. A nonce is used once; the timestamp is the host's clock, which SMSGlobal accepts
only when it is close to its own (keep the host's clock synchronized).

## How it sends

- **Connect** creates the client and calls nothing; `ping` asks the credit balance
  (`GET /v2/user/credit-balance`, free and signed), which checks the key and the secret.
- **One call** per send: `POST /v2/sms` with a message per recipient in `messages`.
- **A message**: `destination` (the E.164 number without `+`), `message`, `origin` (the
  message's or the connection's sender: letters and digits as given, a number without `+`),
  `scheduledDateTime` (`sendAt`), `expiryDateTime` (`validityMs` after `sendAt`, or after now)
  and `notifyUrl`. Times are UTC, written `2026-12-18 10:30:00`.
- **Refused before the call** (`SmsInvalidError` with the `field`):

  | What                                                                                      | `field`    |
  | ----------------------------------------------------------------------------------------- | ---------- |
  | a `template`: the REST API sends a text                                                   | `template` |
  | an alphanumeric sender other than 3 to 11 letters and digits; a number of other than 3-15 | `from`     |

- **Dropped**: the `reference` and the `tags`; a message of SMSGlobal has no field for them
  (`campaign` names a campaign of MXT, not a message).
- **Answer** (`SmsOutsResponse`): a part per message, with `id` (the part), `outgoing_id` (the
  message) and `destination`. The `messageId` of a recipient is its `outgoing_id`, the id the
  delivery reports carry; the parts are matched to the recipients by `destination` (by place when
  the answer names none). A part with an `errorCode` is a refused result, the code its `reason`;
  when every recipient is refused, the send fails with the class of the first one's code (below).
  SMSGlobal answers no id of the whole send; `segments` is the base's count. SMSGlobal splits a
  long text itself (160 GSM-7 or 70 UCS-2 characters a part) and states no limit of parts, so the
  driver refuses none.
- No retries (`docs/design.md`).

## Delivery reports

With delivery receipts turned on in the MXT settings, SMSGlobal calls the `notifyUrl` of a message
whenever its status changes, with `id` (the part), `outgoing_id`, `status` and `update_time`: in
the query (a `GET`, the default), or as a form or JSON body when the address starts with `form+`
or `json+` (`json+https://...`). `report` reads all three, checked by the secret of the address:
give `notifyUrl` with `?secret=<reportSecret>` (`SMS_SMSGLOBAL_REPORT_SECRET`), since SMSGlobal
signs no post-back. The `xml+` form is not read. The handler answers `OK` (the body), so SMSGlobal
knows the notice arrived.

The `messageId` of a report is `outgoing_id`; a message of several parts reports each part.
`status` is the `providerStatus`, `update_time` the time when it can be read.

| `status` (any case)                                                                  | Status      |
| ------------------------------------------------------------------------------------ | ----------- |
| `Delivered`                                                                          | `delivered` |
| `Sent`                                                                               | `sent`      |
| `Scheduled`, `Queued`, `Processing`                                                  | `queued`    |
| `Undelivered`, `Undeliverable`, `Failed`                                             | `failed`    |
| `Expired`                                                                            | `expired`   |
| `Rejected`, `noCredits`, `invalidNumber`, `accountLimitReached`, `countryNotEnabled` | `rejected`  |
| anything else                                                                        | `unknown`   |

SMSGlobal's page shows only `Delivered`; the others are the values of the status filter of
`GET /v2/sms` and of its HTTP API's receipts, so an unlisted one is `unknown`, never a guess.

## Errors

The `errorCode` of a refused part first, then the status (`classOfStatus` of the base, with `402`
as no credit). The `errorCode` is the `reason` of the error.

| SMSGlobal                                                                | Error                    |
| ------------------------------------------------------------------------ | ------------------------ |
| 401, 403                                                                 | `SmsAuthenticationError` |
| `errorCode` `102`, `103` (an invalid number)                             | `SmsInvalidNumberError`  |
| `errorCode` `104` (opted out), `1059` (country not enabled); another 4xx | `SmsRejectedError`       |
| `errorCode` `88` (no credit), `1058` (account limit); 402, 429           | `SmsQuotaError`          |
| 502, 503; SMSGlobal not reached                                          | `SmsUnavailableError`    |
| 408, 504; the client's or the call's time limit                          | `SmsTimeoutError`        |
| another 5xx; an answer without `messages`                                | `SmsProviderError`       |

Relied on: [the REST API page](https://www.smsglobal.com/rest-api/) (the MAC authentication, the
statuses, the post-backs and their `form+`/`json+` addresses, the `OK` answer), [the REST API
reference](https://api.smsglobal.com/v2/doc) (its OpenAPI document: `POST /v2/sms`,
`SmsOutRequest`, `SmsOutgoingResponse` with `errorCode`, the status filter of `GET /v2/sms`,
`GET /v2/user/credit-balance`) and [Delivery receipts](https://www.smsglobal.com/delivery-receipts/)
(the receipt statuses), read 2026-12-18.

## Tests

`smsSuite` and the driver's own checks run against a fake of the API on a local HTTP server
(`vitestKit.useHttpServer` of `@leyyo/test`) through `@leyyo/http-fetch`; the tests check the MAC
of the requests. No test reaches the network.

`test/live.test.ts` sends one real SMS when these are set, and is skipped otherwise; it prints no
value:

```sh
SMS_SMSGLOBAL_API_KEY=<the API key> \
SMS_SMSGLOBAL_API_SECRET=<the API secret> \
SMS_SMSGLOBAL_TEST_TO=<the recipient, E.164> \
npx vitest run test/live.test.ts
```

`SMS_SMSGLOBAL_FROM` is optional.
