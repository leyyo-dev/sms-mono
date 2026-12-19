<!-- prettier-ignore-start -->
<!-- banner:start -->
```text
 ░███████ ░█████████████  ░███████
░██       ░██   ░██   ░██░██
 ░███████ ░██   ░██   ░██ ░███████
       ░██░██   ░██   ░██       ░██
 ░███████ ░██   ░██   ░██ ░███████

 ░███████  ░███████ ░██    ░██ ░███████ ░████████
░██       ░██    ░██░██    ░██░██    ░██░██    ░██
 ░███████ ░█████████ ░██  ░██ ░█████████░██    ░██
       ░██░██         ░██░██  ░██       ░██    ░██
 ░███████  ░███████    ░███    ░███████ ░██    ░██
```
<!-- banner:end -->
<!-- prettier-ignore-end -->

🟩 leyyo
🟩 sms
🟩 seven
🟩 sms77
🟩 germany
🟩 europe
🟩 http
🟩 experimental

🟦 typescript

🟥 x-be-component
🟥 x-mr-child

Stability: experimental, no stability promise yet.

# @leyyo/sms-seven

The [seven.io](https://www.seven.io) driver of the Leyyo SMS senders (seven.io was called
**Sms77** before; the same gateway, account and API keys): `POST /api/sms` of its REST API
through `HttpClient` of `@leyyo/http`, the API key of the account in the `X-Api-Key` header. It
extends `SmsBase` of `@leyyo/sms`, so it has the same `send`, setup, health check, metrics and
errors as every SMS driver. The application attaches an http-client provider
(`@leyyo/http-fetch`, `@leyyo/http-axios`).

```ts
import { FetchProvider } from '@leyyo/http-fetch';
import { SMS_SEVEN_CONFIG, SmsSeven } from '@leyyo/sms-seven';

FetchProvider.create().client({ timeoutMs: 30_000 }).attach();
SmsSeven.configure(SMS_SEVEN_CONFIG); // `main`, SMS_SEVEN_*
```

| Option          | `SMS_SEVEN_*`     | Default                    | What it is                                                                                                   |
| --------------- | ----------------- | -------------------------- | ------------------------------------------------------------------------------------------------------------ |
| `apiKey`        | `API_KEY`         | required                   | an API key of the account (Developer > API keys of the dashboard), sent as `X-Api-Key`                       |
| `baseUrl`       | `BASE_URL`        | `https://gateway.seven.io` | the address of the API (`/api/sms`, `/api/balance` below it): a proxy, a test                                |
| `signingKey`    | `SIGNING_KEY`     | none                       | the signing key of the account (Developer > Settings), with which `report` checks the webhooks               |
| `reportUrl`     | `REPORT_URL`      | the notification's address | the webhook address exactly as it was given to seven.io, which signs it                                      |
| `insecure`      | `INSECURE_REASON` | none                       | `{ reason }`: the exception from the transport policy of `@leyyo/core` for an `http://` baseUrl off loopback |
| `from`          | `FROM`            | the account's default      | the sender of the messages that give none: up to 11 letters and digits, or a number                          |
| `callTimeoutMs` | `CALL_TIMEOUT_MS` | 1 minute                   | one send; also the client's limit; `0` for none                                                              |
| `eager`         | `EAGER`           | off                        | open the connection at start, not on its first send; `SMS_EAGER` wins over it                                |

An `http://` `baseUrl` off loopback is refused when the connection is attached, or at start for a
config (`leyyo.core.transport.refused`), not on its first call; `insecure: { reason }`
(`SMS_SEVEN_INSECURE_REASON`) or the trusted network of the deployment (`TRANSPORT_TRUSTED_HOSTS`)
lets it through; loopback needs neither.

`apiKey`, `baseUrl`, `signingKey` and `reportUrl` are sealed, `apiKey` and `signingKey` secret.
A missing or empty API key stops the connect (`leyyo.sms.seven.missing-api-key`). With an IP
allow list on the account, seven.io takes only the allowed addresses (code `903`). The client
sends no correlation id and no baggage; the legacy `p=<key>` parameter of the API is never used,
the key goes only in the header. `connectTimeoutMs` is not used: opening makes no call.

## How it sends

- **Connect** makes no call. **`ping`** reads the balance of the account (`GET /api/balance`),
  which proves the key and sends nothing; a key's code (`900`-`903`) fails it.
- **One request per message**: `to` holds every recipient, comma separated, in E.164 with its
  `+`. The docs give no limit of recipients per request.
- **Form body** (`application/x-www-form-urlencoded`, `Accept: application/json`): `to`, `text`,
  `from` (the sender as given, a number with its `+`), `delay` (`sendAt`, a UNIX time in
  seconds), `ttl` (`validityMs` in minutes, rounded up, at least 1; seven.io's default is 2,880
  minutes), `foreign_id` (`reference`, returned in the delivery reports).
- **Refused before the call** (`SmsInvalidError` with the `field`):

  | What                                                                                  | `field`     |
  | ------------------------------------------------------------------------------------- | ----------- |
  | a `template`: the SMS endpoint has no templates                                       | `template`  |
  | a `reference` longer than 64 characters or with characters other than `A-Za-z0-9.-_@` | `reference` |

- **Dropped**: `tags` (`label` is one statistics label per send, not tags).
- **Not used**: `flash`, `udh`, `is_binary`, `label`, `performance_tracking`, `get_replies`,
  `files`.
- **Answer**: `success` is the return code of the request: `100` (every recipient taken) or
  `101` (at least one failed); `messages` holds a message per recipient, with its `id` (the
  recipient's `messageId`) and `parts` (its `segments`). A message with `success: false` is
  refused with its `error` (else `error_text`) as its `reason`. When every recipient is refused
  the send fails with the class of the first one's code. Another return code fails the send by
  the table below; `100` without messages fails with `SmsProviderError`. seven.io gives no id of
  the whole send, so the send's `messageId` is the first recipient's.
- No retries (`docs/design.md`). seven.io itself refuses the same text to the same number within
  180 seconds (code `402`) unless the account turns that off.

## Delivery reports

`report` reads the `dlr` webhook of seven.io (made under Developer > Webhooks of the dashboard,
or through its hooks API, for the event `dlr`). seven.io signs every webhook: `X-Signature` is
the hex HMAC-SHA256, keyed with the signing key of the account (`signingKey`,
`SMS_SEVEN_SIGNING_KEY`), of `X-Timestamp`, `X-Nonce`, the method (`POST`), the full address
seven.io called and the hex MD5 of the body, joined by new lines (`X-Account-Id` as a sixth line
when it comes); the driver compares it in constant time. The address is `reportUrl` when given
(give it when a proxy changes the address the application sees), else the address of the
notification, which must then be absolute. `X-Timestamp` must be within 30 seconds of now
(`SMS_SEVEN_REPORT_TOLERANCE_MS`; every attempt is signed anew), and a nonce is taken once per
connection in that time (a replayed webhook is refused); several pods each keep their own nonces.
A failed check throws `SmsReportSignatureError` (401); a missing signing key or a relative
address is a `DeveloperError` (`leyyo.sms.seven.no-signing-key`, `leyyo.sms.seven.report-url`).

The body is `{ webhook_event, webhook_timestamp, data }`; a webhook of another event (`sms_mo`,
...) is checked and answers no report. A `dlr` answers one report: the `messageId` is
`data.msg_id`, `at` is `data.timestamp` (a UNIX time with fractions); `ACCEPTED`, `TRANSMITTED`
and `BUFFERED` are `sent`, `DELIVERED` (and `READ`) `delivered`, `NOTDELIVERED` and `FAILED`
`failed`, `EXPIRED` `expired`, `REJECTED` `rejected`, any other `unknown`; the status is the
reason of the ones not on their way. A `dlr` names no recipient. seven.io tries a webhook up to
14 times over about 3.5 days on a `429`, a `5xx` or no answer within 5 seconds; the application
answers `200` quickly.

## Errors

The return code first (`success` of a JSON answer, or a body that is only the code), whatever
the HTTP status, then the status (`classOfStatus` of the base):

| seven.io code                                                                                                                      | Error                    |
| ---------------------------------------------------------------------------------------------------------------------------------- | ------------------------ |
| `900` (the key), `901` (the signing hash), `902` (the endpoint), `903` (the IP); 401, 403                                          | `SmsAuthenticationError` |
| `202` (an invalid recipient)                                                                                                       | `SmsInvalidNumberError`  |
| `201`, `301`, `305`, `308`, `309`, `401` (text too long), `402` (a duplicate), `406`, `407001`-`407005`, `603`, `802`; another 4xx | `SmsRejectedError`       |
| `403` (the daily limit of a recipient), `500` (credit), `501` (spending limit); 429                                                | `SmsQuotaError`          |
| 502, 503; not reached                                                                                                              | `SmsUnavailableError`    |
| 408, 504; the client's or the call's time limit                                                                                    | `SmsTimeoutError`        |
| `600`, another code; another 5xx; `100` without messages                                                                           | `SmsProviderError`       |

Relied on: [seven.io SMS endpoint](https://docs.seven.io/en/rest-api/endpoints/sms) (`POST
/api/sms`, `X-Api-Key`, the parameters, the JSON answer, the return codes),
[webhooks](https://docs.seven.io/en/rest-api/webhooks) (the `dlr` event, the signature headers,
the retries), [signing](https://docs.seven.io/en/rest-api/signing) (the string to sign, HMAC-SHA256
with the signing key), [status reports](https://docs.seven.io/en/rest-api/endpoints/status-reports)
(the statuses) and [account](https://docs.seven.io/en/rest-api/endpoints/account)
(`GET /api/balance`), read 2026-12-18. The docs give no HTTP status for an error answer and show
no error body, so a code is read from a body of any status and form; they say hex nowhere but
their examples sign in hex; they give no limit of recipients per request, of `ttl`, or of the
length of a text (codes `305` and `401` tell), so the driver refuses none of them.

## Tests

`smsSuite` and the driver's own checks run against a fake of the HTTP API on a local HTTP server
(`vitestKit.useHttpServer` of `@leyyo/test`) through `@leyyo/http-fetch`; no test reaches the
network.

`test/live.test.ts` sends one real SMS when these are set, and is skipped otherwise; it prints no
value:

```sh
SMS_SEVEN_API_KEY=<an API key of the account> \
SMS_SEVEN_TEST_TO=<the recipient, E.164> \
npx vitest run test/live.test.ts
```

`SMS_SEVEN_FROM` sets the sender.
