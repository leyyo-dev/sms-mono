<!-- prettier-ignore-start -->
<!-- banner:start -->
```text
 ░███████ ░█████████████  ░███████
░██       ░██   ░██   ░██░██
 ░███████ ░██   ░██   ░██ ░███████
       ░██░██   ░██   ░██       ░██
 ░███████ ░██   ░██   ░██ ░███████

                    ░██        ░██

 ░███████ ░████████ ░██░██░████░██░██    ░██ ░███████
░██       ░██    ░██░██░███    ░██░██    ░██░██
 ░███████ ░██    ░██░██░██     ░██░██    ░██ ░███████
       ░██░███   ░██░██░██     ░██░██   ░███       ░██
 ░███████ ░██░█████ ░██░██     ░██ ░█████░██ ░███████
          ░██
          ░██
```
<!-- banner:end -->
<!-- prettier-ignore-end -->

🟩 leyyo
🟩 sms
🟩 spirius
🟩 sweden
🟩 nordics
🟩 http
🟩 experimental

🟦 typescript

🟥 x-be-component
🟥 x-mr-child

Stability: experimental, no stability promise yet.

# @leyyo/sms-spirius

The [Spirius](https://www.spirius.com) driver of the Leyyo SMS senders (Spirius is a Swedish SMS
gateway): `POST /sms/mt/send` of its REST SMS API through `HttpClient` of `@leyyo/http`, without
an SDK, authenticated with Basic of the API account. It extends `SmsBase` of `@leyyo/sms`, so it
has the same `send`, setup, health check, metrics and errors as every SMS driver. The application
attaches an http-client provider (`@leyyo/http-fetch`, `@leyyo/http-axios`).

```ts
import { FetchProvider } from '@leyyo/http-fetch';
import { SMS_SPIRIUS_CONFIG, SmsSpirius } from '@leyyo/sms-spirius';

FetchProvider.create().client({ timeoutMs: 30_000 }).attach();
SmsSpirius.configure(SMS_SPIRIUS_CONFIG); // `main`, SMS_SPIRIUS_*
```

| Option          | `SMS_SPIRIUS_*`   | Default                       | What it is                                                                                                                       |
| --------------- | ----------------- | ----------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| `username`      | `USERNAME`        | none                          | the username of the API account (Basic)                                                                                          |
| `password`      | `PASSWORD`        | none                          | the password of the API account                                                                                                  |
| `baseUrl`       | `BASE_URL`        | `https://rest.spirius.com/v1` | the address of the API: `https://rest1.spirius.com/v1` (Karlskrona), `https://rest2.spirius.com/v1` (Stockholm), a proxy, a test |
| `notifyUrl`     | `NOTIFY_URL`      | the account's webhook         | `dlrCallbackUrl`: where Spirius posts the delivery reports; it also sets `deliveryReport`                                        |
| `isDryRun`      | `IS_DRY_RUN`      | `false`                       | `dryRun`: Spirius checks and counts the message but neither sends nor bills it                                                   |
| `reportSecret`  | `REPORT_SECRET`   | none                          | the secret of the address of the delivery reports (`?secret=`)                                                                   |
| `insecure`      | `INSECURE_REASON` | none                          | `{ reason }`: the exception from the transport policy of `@leyyo/core` for an `http://` baseUrl off loopback                     |
| `from`          | `FROM`            | the account's default         | the sender of the messages that give none                                                                                        |
| `callTimeoutMs` | `CALL_TIMEOUT_MS` | 1 minute                      | one send; also the client's limit; `0` for none                                                                                  |
| `eager`         | `EAGER`           | off                           | open the connection at start, not on its first send; `SMS_EAGER` wins over it                                                    |

An `http://` `baseUrl` off loopback is refused when the connection is attached, or at start for a
config (`leyyo.core.transport.refused`), not on its first call; `insecure: { reason }`
(`SMS_SPIRIUS_INSECURE_REASON`) or the trusted network of the deployment (`TRANSPORT_TRUSTED_HOSTS`)
lets it through; loopback needs neither.

`username`, `password` and `baseUrl` are sealed. A missing username or password stops the connect
(`leyyo.sms.spirius.missing-credentials`). Spirius also offers an HMAC-SHA256 signature instead of
Basic; the driver uses Basic, so "Enforce HMAC signature" stays off in the customer portal (the
docs show how the signature is computed but not the headers that carry it). The client sends no
correlation id and no baggage. `connectTimeoutMs` is not used: opening makes no call, nor does
`ping` (the API has no free call).

## How it sends

- **One request per message**: every recipient in `to`, at most 50
  (`SMS_SPIRIUS_MAX_RECIPIENTS`), in E.164 with `+`; one recipient as a string, several as a list.
- **Body**: `message`, `to`, `from` with `fromType` (`alphanumeric` for a sender id,
  `international` for a phone number with `+`, `short` for a short code; without a sender Spirius
  uses the account's default), `sendAt` (UTC as `YYYY-MM-DD HH:mm:ss`, the seconds rounded up)
  with `sendAtTimeZone` `UTC`, `validityPeriod` (`validityMs` in minutes, rounded up),
  `externalMessageId` (`reference`), `deliveryReport` and `dlrCallbackUrl` (`notifyUrl`),
  `dryRun` (`isDryRun`). The encoding is left to Spirius (`auto`).
- **Refused before the call** (`SmsInvalidError` with the `field`):

  | What                                                             | `field`     |
  | ---------------------------------------------------------------- | ----------- |
  | a `template`: the SMS API has none                               | `template`  |
  | more than 50 recipients                                          | `to`        |
  | a text of more than 10 parts (`SMS_SPIRIUS_MAX_PARTS`)           | `text`      |
  | a `validityMs` under 1 minute or over 20,160 minutes (two weeks) | `validity`  |
  | a `reference` longer than 64 characters (`externalMessageId`)    | `reference` |

- **Dropped**: `tags` (the API keeps none; `clientReference` is a reporting project, not a tag).
- **Answer**: `202 Accepted` with `transactionId`, `numberOfSms` and `remainingRequestQuota`; a
  request is taken or refused whole. A list of ids, one per recipient in their order, gives each
  recipient its `messageId`; a single id for several recipients is the send's batch id; a `202`
  without an id fails as `SmsProviderError` (the send could not be followed).
- **Parts**: `numberOfSms` is the parts of the message, the `segments` of every recipient.
- No retries (`docs/design.md`).

## Delivery reports

`report` reads Spirius's SMS status webhook (JSON), checked by the secret of its address: give
Spirius the address with `?secret=<reportSecret>` (`SMS_SPIRIUS_REPORT_SECRET`) as `notifyUrl` or
in the account, since Spirius signs no webhook. The `messageId` is `transactionId`; the report
names no recipient. `result` 1 is `delivered`, 32 (pending) `sent`, 2 (failed) by its
`statusCode`: 1 (not delivered) and 5 (internal error) `failed`, 2 (not routed) `rejected`, 3
(validity expired) `expired`, 4 (unknown transaction) `unknown`; the `statusCode` is the reason
of a failure, `result` the `providerStatus`. `timestamp` in `timezone` (`CET` or `CEST`) is the
time. A body without a `transactionId` gives no report. Spirius retries a webhook until it is
answered `200` or `202` (every minute at first, for up to a week).

## Errors

Spirius answers no error codes, only a `detail` text, which is the error's `reason`; the HTTP
status decides (`classOfStatus` of the base):

| Spirius answer                                                                      | Error                    |
| ----------------------------------------------------------------------------------- | ------------------------ |
| 401 `Not authenticated`, 402 `Account is disabled`, 403 `Source IP not whitelisted` | `SmsAuthenticationError` |
| 400 (a missing parameter, a text over 10 parts); another 4xx                        | `SmsRejectedError`       |
| 429 `Rate limit exceeded`                                                           | `SmsQuotaError`          |
| 502, 503; not reached                                                               | `SmsUnavailableError`    |
| 408, 504; the client's or the call's time limit                                     | `SmsTimeoutError`        |
| 500 `Internal error`; another 5xx; a `202` without a `transactionId`                | `SmsProviderError`       |

Spirius has no answer of its own for a number that cannot get an SMS, so no send fails as
`SmsInvalidNumberError`; such a number is refused with a `400`, or fails later in its report.

Relied on: [SMS API](https://developer.spirius.com/api/sms/) and its
[OpenAPI document](https://developer.spirius.com/redocusaurus/plugin-redoc-4.yaml) (version 1.6.0:
the sites and base URLs, Basic and HMAC-SHA256 authentication, `POST /sms/mt/send` and every field
of its body, at most 50 recipients, up to 10 concatenated SMS, `validityPeriod` from 1 to 20,160
minutes, the `202` answer, the statuses 400, 401, 402, 403, 429 and 500 with their `detail`, the
SMS status webhook and its `result` and `statusCode` values), read 2026-12-18.

## Tests

`smsSuite` and the driver's own checks run against a fake of the SMS API on a local HTTP server
(`vitestKit.useHttpServer` of `@leyyo/test`) through `@leyyo/http-fetch`; no test reaches the
network.

`test/live.test.ts` sends one real SMS when these are set, and is skipped otherwise; it prints no
value:

```sh
SMS_SPIRIUS_USERNAME=<the API user> \
SMS_SPIRIUS_PASSWORD=<its password> \
SMS_SPIRIUS_TEST_TO=<the recipient, E.164> \
npx vitest run test/live.test.ts
```

`SMS_SPIRIUS_FROM` sets the sender, `SMS_SPIRIUS_BASE_URL` the site.
