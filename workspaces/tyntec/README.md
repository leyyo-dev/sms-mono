<!-- prettier-ignore-start -->
<!-- banner:start -->
```text
 ░███████ ░█████████████  ░███████
░██       ░██   ░██   ░██░██
 ░███████ ░██   ░██   ░██ ░███████
       ░██░██   ░██   ░██       ░██
 ░███████ ░██   ░██   ░██ ░███████

   ░██                         ░██
   ░██                         ░██
░████████░██    ░██░████████░████████░███████  ░███████
   ░██   ░██    ░██░██    ░██  ░██  ░██    ░██░██    ░██
   ░██   ░██    ░██░██    ░██  ░██  ░█████████░██
   ░██   ░██   ░███░██    ░██  ░██  ░██       ░██    ░██
    ░████ ░█████░██░██    ░██   ░████░███████  ░███████
                ░██
          ░███████
```
<!-- banner:end -->
<!-- prettier-ignore-end -->

🟩 leyyo
🟩 sms
🟩 tyntec
🟩 germany
🟩 global
🟩 http
🟩 experimental

🟦 typescript

🟥 x-be-component
🟥 x-mr-child

Stability: experimental, no stability promise yet.

# @leyyo/sms-tyntec

The [tyntec](https://www.tyntec.com) driver of the Leyyo SMS senders: `POST /messaging/v1/sms` of
its SMS API through `HttpClient` of `@leyyo/http`, without an SDK. It extends `SmsBase` of
`@leyyo/sms`, so it has the same `send`, setup, health check, metrics and errors as every SMS
driver. The application attaches an http-client provider (`@leyyo/http-fetch`,
`@leyyo/http-axios`).

```ts
import { FetchProvider } from '@leyyo/http-fetch';
import { SMS_TYNTEC_CONFIG, SmsTyntec } from '@leyyo/sms-tyntec';

FetchProvider.create().client({ timeoutMs: 30_000 }).attach();
SmsTyntec.configure(SMS_TYNTEC_CONFIG); // `main`, SMS_TYNTEC_*
```

| Option          | `SMS_TYNTEC_*`    | Default                  | What it is                                                                                                   |
| --------------- | ----------------- | ------------------------ | ------------------------------------------------------------------------------------------------------------ |
| `apiKey`        | `API_KEY`         | required                 | the API key of the account, sent in the header `apikey`                                                      |
| `from`          | `FROM`            | none                     | the sender of the messages that give none; tyntec needs a sender                                             |
| `callbackUrl`   | `CALLBACK_URL`    | none                     | `callbackUrl`: where tyntec posts the delivery reports of every message; none without it                     |
| `reportSecret`  | `REPORT_SECRET`   | none                     | the secret of the callback address (`?secret=...`), checked by `report`                                      |
| `baseUrl`       | `BASE_URL`        | `https://api.tyntec.com` | the address of the API (a proxy, a test)                                                                     |
| `insecure`      | `INSECURE_REASON` | none                     | `{ reason }`: the exception from the transport policy of `@leyyo/core` for an `http://` baseUrl off loopback |
| `callTimeoutMs` | `CALL_TIMEOUT_MS` | 1 minute                 | one send; also the client's limit; `0` for none                                                              |
| `eager`         | `EAGER`           | off                      | open the connection at start, not on its first send; `SMS_EAGER` wins over it                                |

An `http://` `baseUrl` off loopback is refused when the connection is attached, or at start for a
config (`leyyo.core.transport.refused`); `insecure: { reason }` (`SMS_TYNTEC_INSECURE_REASON`) or
the trusted network of the deployment (`TRANSPORT_TRUSTED_HOSTS`) lets it through; loopback needs
neither.

`apiKey` and `baseUrl` are sealed, `apiKey` and `reportSecret` secret. An empty API key stops the
connect (`leyyo.sms.tyntec.missing-credentials`). The client sends no correlation id and no
baggage. `connectTimeoutMs` is not used: opening makes no call, and `ping` only checks that the
connection is open (the API has no free call; the status call needs a request id).

## How it sends

- **One recipient per call**: `POST /messaging/v1/sms` takes one number, so a message to several
  goes as several calls, four at a time (`deliverEach` of the base), and every recipient gets the
  `requestId` its delivery reports carry. A recipient tyntec refuses (a 4xx) is a refused result
  with `tyntec-<problem type>` (or the class name) as its `reason`; any other error stops the
  send; when every number is refused the first error is thrown.
- **Body** (JSON): `to` and `from` (E.164 with its `+`, or the alphanumeric sender of up to 11
  characters), `message`, `encoding` (`UNICODE` for a text the base counts as UCS-2, else `GSM7`;
  never tyntec's default `AUTO`, whose transcoder may change the text), `reference` (tyntec returns
  it in the delivery reports), `sendDateTime` (`sendAt`, whole seconds, `+00:00`), `validity`
  (minutes as text, rounded up, at least 1; tyntec's default is 2,880), `partLimit` (only for a
  text of more than 4 parts, tyntec's default: the parts the base counted), `callbackUrl` and
  `callbackMethod: POST`.
- **Refused before the call** (`SmsInvalidError` with the `field`):

  | What                                       | `field`    |
  | ------------------------------------------ | ---------- |
  | a `template`: the SMS API has no templates | `template` |
  | no sender: tyntec requires `from`          | `from`     |

- **Dropped**: `tags` (the request takes none).
- **Answer** (200): `{ requestId }`, the id of the message (its status is
  `GET /messaging/v1/messages/{requestId}`, which the driver does not call). The base counts the
  parts, as the answer has none. A 200 without a `requestId` is a `SmsProviderError`.
- No retries (`retry: false`), and tyntec documents no idempotency key: a send that timed out may
  have gone.

## Delivery reports

`report` reads tyntec's delivery reports: a POST of the message status to `callbackUrl` (the
fields of `GET /messaging/v1/messages/{requestId}`: `requestId`, `status`, `to`, `errorCode`,
`errorReason`, `doneDate`, `reference`, `parts`), read as JSON; a GET (`callbackMethod: GET`, not
sent by the driver) reads the same names from its query. Keys are read in any case. tyntec signs
no report, so the callback address carries a secret, `?secret=<reportSecret>`
(`checkReportSecret` of the base, compared in constant time): give
`https://<host>/<path>?secret=<value>` as `callbackUrl`.

One report per callback: `requestId` as the message id, `to` (with a `+` added when missing),
`status`, `doneDate` as `at`, and `errorCode` (a GSM error code) as the reason of a failure (the
status itself when there is none). `ACCEPTED` is `queued`, `BUFFERED` (in retry, or handed to an
operator) `sent`, `DELIVERED` `delivered`, `UNDELIVERABLE` `failed`, `REJECTED` `rejected`,
`EXPIRED` `expired`; any other status is `unknown`. A callback without `requestId` gives no
report. tyntec keeps the status for 3 months after its final state.

## Errors

tyntec answers errors as problems of RFC 7807 (`type`, `title`, `status`, `detail`). The last
segment of `type` first, then the HTTP status (`classOfStatus` of the base):

| tyntec                                          | Error                    |
| ----------------------------------------------- | ------------------------ |
| 401, 403 (the key, a sender not assigned to it) | `SmsAuthenticationError` |
| `DataNotParseable`; 400, 404 and other 4xx      | `SmsRejectedError`       |
| 429                                             | `SmsQuotaError`          |
| 502, 503; tyntec not reached                    | `SmsUnavailableError`    |
| 408, 504; the client's or the call's time limit | `SmsTimeoutError`        |
| 500 and other 5xx; a 200 without a `requestId`  | `SmsProviderError`       |

tyntec documents no problem type for a refused number, so the driver gives no
`SmsInvalidNumberError`; such a number is a `SmsRejectedError` (a refused result in a send to
several).

Relied on: [the SMS API reference](https://api.tyntec.com/reference/sms/current.html) and its
OpenAPI file in [tyntec/api-collection](https://github.com/tyntec/api-collection/blob/master/sms/v1/openapi.yaml)
(`POST /messaging/v1/sms`, the `apikey` header, the request fields, `RestMessageResponse`, the
delivery states, `GET /messaging/v1/messages/{requestId}`, the problem answers), read
2026-12-18. The reference page did not answer from here; the OpenAPI file (last changed
2023-04-12) was read instead. It gives no schema of the delivery report beyond "we will POST the
status to the defined URL", no list of problem types beyond `DataNotParseable`, no rate limits
and no answer example of the send; the driver reads the report as the status of the message and
the answer's `requestId`.

## Tests

`smsSuite` and the driver's own checks run against a fake of the SMS API on a local HTTP server
(`vitestKit.useHttpServer` of `@leyyo/test`) through `@leyyo/http-fetch`; no test reaches the
network.

`test/live.test.ts` sends one real SMS when these are set, and is skipped otherwise (it waits for
an account); it prints no value:

```sh
SMS_TYNTEC_API_KEY=<API key> \
SMS_TYNTEC_FROM=<the sender> \
SMS_TYNTEC_TEST_TO=<the recipient, E.164> \
npx vitest run test/live.test.ts
```
