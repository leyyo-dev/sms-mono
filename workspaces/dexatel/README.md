<!-- prettier-ignore-start -->
<!-- banner:start -->
```text
 ░███████ ░█████████████  ░███████
░██       ░██   ░██   ░██░██
 ░███████ ░██   ░██   ░██ ░███████
       ░██░██   ░██   ░██       ░██
 ░███████ ░██   ░██   ░██ ░███████

       ░██                             ░██            ░██
       ░██                             ░██            ░██
 ░████████ ░███████░██    ░██░██████░████████░███████ ░██
░██    ░██░██    ░██░██  ░██      ░██  ░██  ░██    ░██░██
░██    ░██░█████████ ░█████  ░███████  ░██  ░█████████░██
░██   ░███░██       ░██  ░██░██   ░██  ░██  ░██       ░██
 ░█████░██ ░███████░██    ░██░█████░██  ░████░███████ ░██
```
<!-- banner:end -->
<!-- prettier-ignore-end -->

🟩 leyyo
🟩 sms
🟩 dexatel
🟩 global
🟩 http
🟩 experimental

🟦 typescript

🟥 x-be-component
🟥 x-mr-child

Stability: experimental, no stability promise yet.

# @leyyo/sms-dexatel

The [Dexatel](https://dexatel.com) driver of the Leyyo SMS senders: `POST /v1/messages` of its
Messages API, restricted to the SMS channel, through `HttpClient` of `@leyyo/http`, the API key in
the `X-Dexatel-Key` header. It extends `SmsBase` of `@leyyo/sms`, so it has the same `send`,
setup, health check, metrics and errors as every SMS driver. The application attaches an
http-client provider (`@leyyo/http-fetch`, `@leyyo/http-axios`). No SDK.

```ts
import { FetchProvider } from '@leyyo/http-fetch';
import { SMS_DEXATEL_CONFIG, SmsDexatel } from '@leyyo/sms-dexatel';

FetchProvider.create().client({ timeoutMs: 30_000 }).attach();
SmsDexatel.configure(SMS_DEXATEL_CONFIG); // `main`, SMS_DEXATEL_*
```

| Option          | `SMS_DEXATEL_*`   | Default                   | What it is                                                                                                   |
| --------------- | ----------------- | ------------------------- | ------------------------------------------------------------------------------------------------------------ |
| `apiKey`        | `API_KEY`         | required                  | the API key of the account, from the Dexatel dashboard                                                       |
| `from`          | `FROM`            | none                      | the sender of the messages that give none; Dexatel needs one in every message                                |
| `webhookSecret` | `WEBHOOK_SECRET`  | none                      | the `secret` of the `DELIVERY` webhook, with which Dexatel signs its reports; checked by `report`            |
| `baseUrl`       | `BASE_URL`        | `https://api.dexatel.com` | the address of the API (a proxy, a test)                                                                     |
| `insecure`      | `INSECURE_REASON` | none                      | `{ reason }`: the exception from the transport policy of `@leyyo/core` for an `http://` baseUrl off loopback |
| `callTimeoutMs` | `CALL_TIMEOUT_MS` | 1 minute                  | one call; also the client's limit; `0` for none                                                              |
| `eager`         | `EAGER`           | off                       | open the connection at start, not on its first send; `SMS_EAGER` wins over it                                |

An `http://` `baseUrl` off loopback is refused when the connection is attached, or at start for a
config (`leyyo.core.transport.refused`); `insecure: { reason }` (`SMS_DEXATEL_INSECURE_REASON`) or
the trusted network of the deployment (`TRANSPORT_TRUSTED_HOSTS`) lets it through; loopback needs
neither.

`apiKey`, `baseUrl` and `webhookSecret` are sealed, `apiKey` and `webhookSecret` secret. An empty
API key stops the connect (`leyyo.sms.dexatel.missing-api-key`). The client sends no correlation
id, no baggage and no `Authorization` header. Opening makes no call; `ping` lists one sender of the
account (`GET /v1/senders?page_size=1`), which is free and proves the key.

## How it sends

- **One call per recipient** (`deliverEach`, 4 at a time): Dexatel takes up to 10 numbers a call,
  but its reference documents the answer of one message (`MessageResponseDto`) only, so the driver
  sends each number on its own and gets the id of each message.
- **Body**: `{ data: { channel: 'SMS', from, to: [number], text, number_formatting: false,
payload } }`. `channel` is always `SMS`, never Viber or WhatsApp of the account.
- **Numbers**: the country code and the number, digits only (`447700900123`), as Dexatel asks.
  `number_formatting` is off: the numbers are E.164 already, so no `0` is taken off after the
  country code. A phone number as sender is written the same way; a sender name as it is.
- **The caller's reference** goes as `payload` (up to 500 characters), which Dexatel sends back in
  its delivery reports; a longer one is dropped.
- **Refused before the call** (`SmsInvalidError` with the `field`):

  | What                                                                  | `field`    |
  | --------------------------------------------------------------------- | ---------- |
  | a `template`: Dexatel's templates are UUIDs with positional variables | `template` |
  | a message without a sender (`from`), which Dexatel requires           | `from`     |
  | a text over 1,000 characters (`SMS_DEXATEL_MAX_TEXT`, code `1510`)    | `text`     |
  | a `sendAt`: the API has no send time                                  | `send-at`  |
  | a `validityMs`: the API has no validity                               | `validity` |

- **Dropped**: `tags` (the API keeps none).
- **Answer**: the message's `id` (the `messageId` of the recipient and of its delivery reports),
  `status` and `segment_count` (its `segments`). The answer is read as it is or inside `data` (an
  object or the first of a list), since the reference documents a bare object while Dexatel's
  other answers are wrapped in `data`. A message answered as `failed`, `rejected`, `blocked`,
  `unsubscribed` or `expired` is a refused result with that status as `reason`; an answer
  without an `id` is a `SmsProviderError`.
- No retries (`docs/design.md`).

## Delivery reports

`report` reads the reports of a webhook with `event: DELIVERY` (`POST /v1/webhooks`, with the
callback address, a `name` and a `secret`): `{ data: { message_id, event, status, channel, to,
mccmnc, price, timestamp, payload } }`. `X-Dexatel-Signature` is the HMAC-SHA256 of the raw body
keyed with the webhook's `secret` (`webhookSecret`, `SMS_DEXATEL_WEBHOOK_SECRET`), compared in
constant time as base64 (the form of the docs' example) or hex; a report without it or with
another one is refused (`SmsReportSignatureError`), and a missing secret is
`leyyo.sms.dexatel.no-webhook-secret`. The `messageId` is `message_id`; `to` comes back in E.164.
`DELIVERED` and `READ` are `delivered`, `FAILED` `failed`, `REJECTED` `rejected`, `EXPIRED`
`expired` (any case: the docs list upper case, their example sends lower case). A report of
another channel or event is left out. The `timestamp` carries no offset, so it is left out; the
report carries no failure code, so it has no `reason`.

## Errors

Dexatel's code first (`code` of the first entry of `errors`, or a `code` of the answer), then the
status (`classOfStatus` of the base). The code is the `reason` of the error.

| Dexatel code                                                                                                                                   | Error                    |
| ---------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------ |
| `1504`, `1505`, `1595` (sender), `1625` (sender blocked), `1524` (account not activated); 401, 403                                             | `SmsAuthenticationError` |
| `1506` (no recipients), `1523` (invalid number)                                                                                                | `SmsInvalidNumberError`  |
| `1005`, `1007`, `1503`, `1507`, `1508`, `1510`, `1515`, `1518`, `1519`, `1530` (blocked number), `1531` (blocked country), `1705`; another 4xx | `SmsRejectedError`       |
| `1525` (test message limit), `1588` (country limit), `1590` (number limit); 429                                                                | `SmsQuotaError`          |
| `1589` (account being prepared); 502, 503; not reached                                                                                         | `SmsUnavailableError`    |
| 408, 504; the client's or the call's time limit                                                                                                | `SmsTimeoutError`        |
| `1535` (opt-out link); another 5xx; an answer without an `id`                                                                                  | `SmsProviderError`       |

Relied on: [Send Message](https://developers.dexatel.com/reference/messages-send) (the endpoint,
the key header, the body, the 10-recipient and 1,000-character limits, the answer, the error
codes), [Get Your Senders](https://developers.dexatel.com/reference/senders-get) (`ping`),
[Create webhook](https://developers.dexatel.com/reference/webhooks-create) (the `DELIVERY`
event and its `secret`), [Delivery webhooks](https://developers.dexatel.com/docs/webhooks-delivery)
(the report, its statuses, its signature) and
[Status and error codes](https://developers.dexatel.com/docs/status-and-error-codes) (the HTTP
statuses and the `errors` body), read 2026-12-18. The docs do not show the answer of a send to
several numbers, the encoding of the signature, the retries of a webhook, nor how a phone number
as sender is written; the driver sends one number per call, takes base64 or hex, and writes a
phone sender like the recipients.

## Tests

`smsSuite` and the driver's own checks run against a fake of the API on a local HTTP server
(`vitestKit.useHttpServer` of `@leyyo/test`) through `@leyyo/http-fetch`; no test reaches the
network.

`test/live.test.ts` sends one real SMS when these are set, and is skipped otherwise; it prints no
value:

```sh
SMS_DEXATEL_API_KEY=<the API key> \
SMS_DEXATEL_FROM=<an allowed sender> \
SMS_DEXATEL_TEST_TO=<the recipient, E.164> \
npx vitest run test/live.test.ts
```
