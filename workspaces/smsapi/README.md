<!-- prettier-ignore-start -->
<!-- banner:start -->
```text
 ░███████ ░█████████████  ░███████
░██       ░██   ░██   ░██░██
 ░███████ ░██   ░██   ░██ ░███████
       ░██░██   ░██   ░██       ░██
 ░███████ ░██   ░██   ░██ ░███████

                                                       ░██

 ░███████ ░█████████████  ░███████  ░██████  ░████████ ░██
░██       ░██   ░██   ░██░██             ░██ ░██    ░██░██
 ░███████ ░██   ░██   ░██ ░███████  ░███████ ░██    ░██░██
       ░██░██   ░██   ░██       ░██░██   ░██ ░███   ░██░██
 ░███████ ░██   ░██   ░██ ░███████  ░█████░██░██░█████ ░██
                                             ░██
                                             ░██
```
<!-- banner:end -->
<!-- prettier-ignore-end -->

🟩 leyyo
🟩 sms
🟩 smsapi
🟩 poland
🟩 europe
🟩 http
🟩 experimental

🟦 typescript

🟥 x-be-component
🟥 x-mr-child

Stability: experimental, no stability promise yet.

# @leyyo/sms-smsapi

The [SMSAPI](https://www.smsapi.com) driver of the Leyyo SMS senders: `POST /sms.do` of its HTTP
API through `HttpClient` of `@leyyo/http`, the OAuth token of the account as
`Authorization: Bearer`. It extends `SmsBase` of `@leyyo/sms`, so it has the same `send`, setup,
health check, metrics and errors as every SMS driver. The application attaches an http-client
provider (`@leyyo/http-fetch`, `@leyyo/http-axios`).

```ts
import { FetchProvider } from '@leyyo/http-fetch';
import { SMS_SMSAPI_CONFIG, SmsSmsapi } from '@leyyo/sms-smsapi';

FetchProvider.create().client({ timeoutMs: 30_000 }).attach();
SmsSmsapi.configure(SMS_SMSAPI_CONFIG); // `main`, SMS_SMSAPI_*
```

An account of smsapi.pl calls its own address:

```ts
import { SMS_SMSAPI_BASE_URL_PL, SmsSmsapi } from '@leyyo/sms-smsapi';

SmsSmsapi.configure({ token: process.env.SMSAPI_TOKEN ?? '', baseUrl: SMS_SMSAPI_BASE_URL_PL });
```

| Option          | `SMS_SMSAPI_*`    | Default                  | What it is                                                                                                                                               |
| --------------- | ----------------- | ------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `token`         | `TOKEN`           | required                 | an OAuth token of the account (OAuth Tokens on smsapi.com, Tokeny API on smsapi.pl), sent as `Bearer`                                                    |
| `baseUrl`       | `BASE_URL`        | `https://api.smsapi.com` | the address of the API: `https://api.smsapi.pl` (`SMS_SMSAPI_BASE_URL_PL`) for smsapi.pl, the backups `https://api2.smsapi.com` / `.pl`, a proxy, a test |
| `notifyUrl`     | `NOTIFY_URL`      | the portal's callback    | `notify_url`: where SMSAPI sends the delivery reports of the messages                                                                                    |
| `reportSecret`  | `REPORT_SECRET`   | none                     | the secret of the address of the delivery reports (`?secret=`), checked by `report`                                                                      |
| `insecure`      | `INSECURE_REASON` | none                     | `{ reason }`: the exception from the transport policy of `@leyyo/core` for an `http://` baseUrl off loopback                                             |
| `from`          | `FROM`            | SMSAPI's `Test`          | the sender of the messages that give none: an active sender name of the account                                                                          |
| `callTimeoutMs` | `CALL_TIMEOUT_MS` | 1 minute                 | one send; also the client's limit; `0` for none                                                                                                          |
| `eager`         | `EAGER`           | off                      | open the connection at start, not on its first send; `SMS_EAGER` wins over it                                                                            |

An `http://` `baseUrl` off loopback is refused when the connection is attached, or at start for a
config (`leyyo.core.transport.refused`), not on its first call; `insecure: { reason }`
(`SMS_SMSAPI_INSECURE_REASON`) or the trusted network of the deployment (`TRANSPORT_TRUSTED_HOSTS`)
lets it through; loopback needs neither.

`token` and `baseUrl` are sealed, `token` and `reportSecret` secret. A missing or empty token stops
the connect (`leyyo.sms.smsapi.missing-token`). With the IP filter of the account on, SMSAPI takes
only the allowed addresses (error 105). The client sends no correlation id and no baggage; the
`access_token` parameter of the API is never used, the token goes only in the header.
`connectTimeoutMs` is not used: opening makes no call.

## How it sends

- **Connect** makes no call. **`ping`** reads the profile of the account (`GET /profile`), which
  proves the token and sends nothing.
- **One request per message**: `to` holds every recipient, comma separated, at most 10,000
  (`SMS_SMSAPI_MAX_RECIPIENTS`, SMSAPI's recommended limit of a bulk send).
- **Form body** (`application/x-www-form-urlencoded`): `to`, `from` (the sender; SMSAPI takes only
  active sender names of the account and sends from `Test` without one), `message`,
  `format=json`, `encoding=utf-8`, `date` (`sendAt`, a UNIX time in seconds), `expiration_date`
  (the send time plus `validityMs`, a UNIX time in seconds, rounded up), `max_parts=10` for a text
  of more than 6 parts, `idx` (`reference`, returned in the delivery reports), `notify_url`.
- **Numbers**: E.164 without the `+`; a numeric sender without the `+` too.
- **Refused before the call** (`SmsInvalidError` with the `field`):

  | What                                                                        | `field`     |
  | --------------------------------------------------------------------------- | ----------- |
  | a `template`: SMSAPI's templates take positional values (`param1`..`4`)     | `template`  |
  | a text of more than 10 parts (`max_parts` goes up to 10, error 12)          | `text`      |
  | more than 10,000 recipients                                                 | `to`        |
  | a `validityMs` under 15 minutes or above 72 hours                           | `validity`  |
  | a `sendAt` more than 90 days ahead (3 months, error 50)                     | `send-at`   |
  | a `reference` longer than 255 characters (error 27) or with `\|` (error 20) | `reference` |

- **Dropped**: `tags` (the API keeps none).
- **Answer**: `list` holds a message per recipient, with its `id` (the recipient's `messageId`)
  and `parts` (its `segments`). A recipient answered with an `error` is refused with that code as
  its `reason`; one SMSAPI left out of the list (an invalid or blacklisted number) is refused with
  `13`. When every recipient is refused the send fails with the class of the first one's code.
  An answer without a `list` fails with `SmsProviderError`. SMSAPI gives no id of the whole send,
  so the send's `messageId` is the first recipient's.
- No retries (`docs/design.md`).

## Delivery reports

`report` reads the callback of the delivery reports (the address of the customer portal's
callback settings, or `notifyUrl` per message), checked by the secret of its address: give
SMSAPI the address with `?secret=<reportSecret>` (`SMS_SMSAPI_REPORT_SECRET`), since SMSAPI signs
no callback. The fields come in the query of a `GET` (or in a form body): `MsgId`, `status`,
`status_name`, `idx`, `donedate`, `to`, ...; each carries up to 5 values, comma separated, one per
message, so a callback gives up to 5 reports. The `messageId` is `MsgId`; `at` is `donedate` (a
UNIX time); `QUEUE` is `queued`, `ACCEPTED` and `SENT` `sent`, `DELIVERED` `delivered`,
`UNDELIVERED`, `FAILED` and `STOP` `failed`, `EXPIRED` `expired`, `REJECTED` `rejected`,
`UNKNOWN`, `NOT_FOUND` and any other `unknown`; the status name is the reason of the ones not on
their way. The address answers `OK`, or SMSAPI calls it again; the application writes that answer.

## Errors

The `error` of the answer first (a number, or `authorization_failed`), also in a `200`, then the
status (`classOfStatus` of the base):

| SMSAPI code                                                                                                        | Error                    |
| ------------------------------------------------------------------------------------------------------------------ | ------------------------ |
| `14` (a wrong sender name), `101`, `102`, `105` (IP filter), `401`, `authorization_failed`; 401, 403               | `SmsAuthenticationError` |
| `13` (no valid number)                                                                                             | `SmsInvalidNumberError`  |
| `11`, `12`, `17`, `18`, `19`, `20`, `25`, `27`, `28`, `30`, `50`, `53`, `54`, `56`, `57`, `59`, `106`; another 4xx | `SmsRejectedError`       |
| `52` (10 sends to a number in 60 seconds), `103` (credits), `202`, `203`; 429                                      | `SmsQuotaError`          |
| 502, 503; not reached                                                                                              | `SmsUnavailableError`    |
| 408, 504; the client's or the call's time limit                                                                    | `SmsTimeoutError`        |
| `8`, `200`, `201`, `999`, another code in a `200`; another 5xx; an answer without a `list`                         | `SmsProviderError`       |

Relied on: [SMSAPI documentation](https://www.smsapi.com/docs/) (`POST /sms.do` and its
parameters, the Bearer token, the JSON answer and its error answer, the error codes, the
statuses, the delivery report callback, `GET /profile`, the limits) and
[SMSAPI.pl documentation](https://www.smsapi.pl/docs/) (`https://api.smsapi.pl`, the same API),
read 2026-12-18. The docs give `expiration_date` as 15 minutes to 72 hours after the send, while
error 56 says 1 to 72 hours; the driver takes 15 minutes. They give no HTTP status for an error
answer of `sms.do`, so a code is read from a body of any status.

## Tests

`smsSuite` and the driver's own checks run against a fake of the HTTP API on a local HTTP server
(`vitestKit.useHttpServer` of `@leyyo/test`) through `@leyyo/http-fetch`; no test reaches the
network.

`test/live.test.ts` sends one real SMS when these are set, and is skipped otherwise; it prints no
value:

```sh
SMS_SMSAPI_TOKEN=<an OAuth token of the account> \
SMS_SMSAPI_TEST_TO=<the recipient, E.164> \
npx vitest run test/live.test.ts
```

`SMS_SMSAPI_FROM` sets the sender name (an active one of the account);
`SMS_SMSAPI_BASE_URL=https://api.smsapi.pl` for an account of smsapi.pl.
