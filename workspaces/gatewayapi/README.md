<!-- prettier-ignore-start -->
<!-- banner:start -->
```text
 ░███████ ░█████████████  ░███████
░██       ░██   ░██   ░██░██
 ░███████ ░██   ░██   ░██ ░███████
       ░██░██   ░██   ░██       ░██
 ░███████ ░██   ░██   ░██ ░███████

                     ░██                                                                   ░██
                     ░██
 ░████████ ░██████░████████░███████ ░██    ░██    ░██░██████ ░██    ░██ ░██████  ░████████ ░██
░██    ░██      ░██  ░██  ░██    ░██░██    ░██    ░██     ░██░██    ░██      ░██ ░██    ░██░██
░██    ░██ ░███████  ░██  ░█████████ ░██  ░████  ░██ ░███████░██    ░██ ░███████ ░██    ░██░██
░██   ░███░██   ░██  ░██  ░██         ░██░██ ░██░██ ░██   ░██░██   ░███░██   ░██ ░███   ░██░██
 ░█████░██ ░█████░██  ░████░███████    ░███   ░███   ░█████░██░█████░██ ░█████░██░██░█████ ░██
       ░██                                                          ░██          ░██
 ░███████                                                     ░███████           ░██
```
<!-- banner:end -->
<!-- prettier-ignore-end -->

🟩 leyyo
🟩 sms
🟩 gatewayapi
🟩 denmark
🟩 europe
🟩 http
🟩 experimental

🟦 typescript

🟥 x-be-component
🟥 x-mr-child

Stability: experimental, no stability promise yet.

# @leyyo/sms-gatewayapi

The [GatewayAPI](https://gatewayapi.com) driver of the Leyyo SMS senders: `POST /mobile/multi` of
its Mobile Messaging API through `HttpClient` of `@leyyo/http`, an API token in
`Authorization: Token <token>`. It extends `SmsBase` of `@leyyo/sms`, so it has the same `send`,
setup, health check, metrics and errors as every SMS driver. The application attaches an
http-client provider (`@leyyo/http-fetch`, `@leyyo/http-axios`). No SDK; the legacy REST API
(`/rest/mtsms`), which GatewayAPI deprecates, is not used.

```ts
import { FetchProvider } from '@leyyo/http-fetch';
import { SMS_GATEWAYAPI_CONFIG, SmsGatewayapi } from '@leyyo/sms-gatewayapi';

FetchProvider.create().client({ timeoutMs: 30_000 }).attach();
SmsGatewayapi.configure(SMS_GATEWAYAPI_CONFIG); // `main`, SMS_GATEWAYAPI_*
```

| Option          | `SMS_GATEWAYAPI_*` | Default        | What it is                                                                                                   |
| --------------- | ------------------ | -------------- | ------------------------------------------------------------------------------------------------------------ |
| `token`         | `TOKEN`            | required       | an API token of the account (API keys of the dashboard), sent as `Authorization: Token <token>`              |
| `region`        | `REGION`           | `global`       | the platform of the account: `global` (`messaging.gatewayapi.com`) or `eu` (`messaging.gatewayapi.eu`)       |
| `baseUrl`       | `BASE_URL`         | the region's   | the address of the API (`/mobile/multi` below it): a proxy, a test                                           |
| `reportSecret`  | `REPORT_SECRET`    | none           | the secret key of the webhook, with which `report` checks the signature of the events                        |
| `insecure`      | `INSECURE_REASON`  | none           | `{ reason }`: the exception from the transport policy of `@leyyo/core` for an `http://` baseUrl off loopback |
| `from`          | `FROM`             | none, required | the sender of the messages that give none: 3 to 11 letters and digits, or a number of up to 15 digits        |
| `callTimeoutMs` | `CALL_TIMEOUT_MS`  | 1 minute       | one send; also the client's limit; `0` for none                                                              |
| `eager`         | `EAGER`            | off            | open the connection at start, not on its first send; `SMS_EAGER` wins over it                                |

An `http://` `baseUrl` off loopback is refused when the connection is attached, or at start for a
config (`leyyo.core.transport.refused`), not on its first call; `insecure: { reason }`
(`SMS_GATEWAYAPI_INSECURE_REASON`) or the trusted network of the deployment
(`TRANSPORT_TRUSTED_HOSTS`) lets it through; loopback needs neither.

`token`, `region` and `baseUrl` are sealed, `token` and `reportSecret` secret. A token works only
on the platform it was made on: an EU token against `messaging.gatewayapi.eu`. A missing or empty
token stops the connect (`leyyo.sms.gatewayapi.missing-token`), as does a region other than
`global` and `eu` (`leyyo.sms.gatewayapi.invalid-region`). The client sends no correlation id and
no baggage. `connectTimeoutMs` is not used: opening makes no call.

## How it sends

- **Connect** makes no call. The API has no call that sends nothing (no balance or status
  lookup), so **`ping`** only checks that the connection is open.
- **One request per send**: `POST /mobile/multi` with one message object per recipient (up to
  1,000, `SMS_GATEWAYAPI_MAX_RECIPIENTS`), each processed as if sent alone.
- **JSON body** (`messages[]`): `sender` (the sender as given, a number as its digits),
  `recipient` (the MSISDN as an integer: the digits of E.164), `message` (the text),
  `reference` (`reference`, echoed in the answer and every status event), `expiration`
  (`validityMs` as an ISO 8601 duration in seconds, rounded up, `PT5401S`; GatewayAPI's default
  and maximum are 5 days). `priority` stays `normal` (`urgent` is SMS PLUS, priced higher) and no
  `label` is sent. Message class and encoding are chosen by GatewayAPI.
- **Refused before the call** (`SmsInvalidError` with the `field`):

  | What                                                                      | `field`    |
  | ------------------------------------------------------------------------- | ---------- |
  | a `template`: the API sends a text                                        | `template` |
  | a text of more than 39,015 characters (`SMS_GATEWAYAPI_MAX_TEXT`)         | `text`     |
  | a `sendAt`: the API has no send time (the legacy `sendtime` is gone)      | `send-at`  |
  | a `validityMs` over 5 days                                                | `validity` |
  | more than 1,000 recipients                                                | `to`       |
  | no sender, or one shorter than 3 characters: GatewayAPI requires `sender` | `from`     |

- **Dropped**: `tags` (`label` is one statistics label per message, not tags).
- **Answer**: `202` with `responses`, a `msg_id` (a ULID, a string) per message; each is the
  `messageId` of its recipient, matched by number, else by position. A recipient without an
  answer is refused (`not-answered`); an answer without any fails the send with
  `SmsProviderError`. GatewayAPI gives no id of the whole send and no parts, so the send's
  `messageId` is the first recipient's. GatewayAPI checks the whole request first: one invalid
  message fails it with `422`.
- Insufficient credit does not fail the send: GatewayAPI accepts the message and a `REJECTED`
  status event follows (code `0x1092`).
- No retries (`docs/design.md`).

## Delivery reports

`report` reads the events of a webhook configured on the account (Webhooks of the dashboard; the
Mobile Messaging API has no callback address per message). GatewayAPI signs every event:
`Signature: v1=<hex>` is the HMAC-SHA256 of the raw body, keyed with the secret key set on the
webhook (`reportSecret`, `SMS_GATEWAYAPI_REPORT_SECRET`); the driver compares it in constant time
(a list of `v1=` entries is taken, any may match). A failed check throws
`SmsReportSignatureError` (401); a missing secret is a `DeveloperError`
(`leyyo.sms.gatewayapi.no-report-secret`). The age of an event is not checked: GatewayAPI retries
a failed delivery with backoff for at least 24 hours and the docs do not say whether `timestamp`
is renewed per attempt.

The body is `{ event_id, timestamp, event_type, event }`. A status event (`message.status.sms`,
`message.status.rcs`) answers one report: the `messageId` is `event.msg_id`, `to` is
`event.recipient` in E.164, `at` is `event.status_at`; `WAITING` and `SCHEDULED` are `queued`,
`ENROUTE`, `BUFFERED` and `ACCEPTED` (taken by the operator, no handset receipt) `sent`,
`DELIVERED` (and `READ` of RCS) `delivered`, `UNDELIVERABLE`, `DELETED` and `SKIPPED` `failed`,
`EXPIRED` `expired`, `REJECTED` `rejected`, any other `unknown`. The reason of the ones not on
their way is `event.error.hex_code` (`0x1092`, the SMS error codes of GatewayAPI), else the
status. Any other event (an incoming message, `user-message.*`) is checked and answers no report.
GatewayAPI expects a `2xx` within 5 seconds, else it tries again later.

## Errors

The code of an error answer first (`{ code: '0x0216', message }`, the API error codes), then the
invalid field of a validation error (`422`, `{ detail: [{ loc, msg, type }] }`), then the status
(`classOfStatus` of the base); the code, else the field, is the `reason`:

| GatewayAPI                                                                                                        | Error                    |
| ----------------------------------------------------------------------------------------------------------------- | ------------------------ |
| `0x0210`-`0x0213` (credentials, IP), `0x0217` (country), `0x021D`, `0x021F`, `0x0229` (token), `0x022A`; 401, 403 | `SmsAuthenticationError` |
| `0x0313` (a blocked country); a `422` on `recipient`                                                              | `SmsInvalidNumberError`  |
| `0x0214`, `0x0215` (blacklisted), `0x0310`, `0x0312` (content); 400, `422` on another field, another 4xx          | `SmsRejectedError`       |
| `0x0216` (credit); 429                                                                                            | `SmsQuotaError`          |
| 502, 503; not reached                                                                                             | `SmsUnavailableError`    |
| 408, 504; the client's or the call's time limit                                                                   | `SmsTimeoutError`        |
| 500, another 5xx; an answer without ids                                                                           | `SmsProviderError`       |

Relied on: [Mobile Messaging API overview](https://gatewayapi.com/docs/message/overview/) (the
hosts, `Token` auth, `POST /mobile/single`, the optional fields, the error statuses, the webhook
envelope and its HMAC signature), [migration from the legacy REST API](https://gatewayapi.com/docs/message/migration/)
(`POST /mobile/multi`, 1,000 messages, 403 for auth failures, `202`, the field limits, the
deprecation of `/rest/mtsms`), the [OpenAPI spec](https://messaging.gatewayapi.com/openapi.json)
(the schemas, the status enum, `HTTPValidationError`), [webhooks](https://gatewayapi.com/docs/webhooks/)
(retries, 5 seconds), [delivery states](https://gatewayapi.com/docs/states/) and
[error codes](https://gatewayapi.com/docs/error-codes/), read 2026-12-18 (through the identical
`gatewayapi.eu/docs` mirror). The docs show no body for a `403` or `500` of the new API, so the
legacy `{ code, message }` form is read when it comes and the status decides otherwise; they say
nothing of rate limits (a `429` is a quota error).

## Tests

`smsSuite` and the driver's own checks run against a fake of the HTTP API on a local HTTP server
(`vitestKit.useHttpServer` of `@leyyo/test`) through `@leyyo/http-fetch`; no test reaches the
network.

`test/live.test.ts` sends one real SMS when these are set, and is skipped otherwise; it prints no
value:

```sh
SMS_GATEWAYAPI_TOKEN=<an API token of the account> \
SMS_GATEWAYAPI_FROM=<the sender> \
SMS_GATEWAYAPI_TEST_TO=<the recipient, E.164> \
npx vitest run test/live.test.ts
```

`SMS_GATEWAYAPI_REGION=eu` for an account on the EU platform.
