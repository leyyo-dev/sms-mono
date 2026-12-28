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
 ░███████ ░██████  ░███████ ░██    ░██ ░███████  ░███████ ░████████  ░████████ ░███████ ░█████████████  ░███████
░██    ░██     ░██░██       ░██    ░██░██       ░██    ░██░██    ░██░██    ░██░██       ░██   ░██   ░██░██
░█████████░███████ ░███████ ░██    ░██ ░███████ ░█████████░██    ░██░██    ░██ ░███████ ░██   ░██   ░██ ░███████
░██      ░██   ░██       ░██░██   ░███       ░██░██       ░██    ░██░██   ░███       ░██░██   ░██   ░██       ░██
 ░███████ ░█████░██░███████  ░█████░██ ░███████  ░███████ ░██    ░██ ░█████░██ ░███████ ░██   ░██   ░██ ░███████
                                   ░██
                             ░███████
```
<!-- banner:end -->
<!-- prettier-ignore-end -->

🟩 leyyo
🟩 sms
🟩 easysendsms
🟩 global
🟩 http
🟩 experimental

🟦 typescript

🟥 x-be-component
🟥 x-mr-child

Stability: experimental, no stability promise yet.

# @leyyo/sms-easysendsms

The [EasySendSMS](https://www.easysendsms.com) driver of the Leyyo SMS senders: the REST API v1
(`POST /v1/rest/sms/send`) through `HttpClient` of `@leyyo/http`, without an SDK. It extends
`SmsBase` of `@leyyo/sms`, so it has the same `send`, setup, health check, metrics and errors as
every SMS driver. The application attaches an http-client provider (`@leyyo/http-fetch`,
`@leyyo/http-axios`).

```ts
import { FetchProvider } from '@leyyo/http-fetch';
import { SMS_EASYSENDSMS_CONFIG, SmsEasysendsms } from '@leyyo/sms-easysendsms';

FetchProvider.create().client({ timeoutMs: 30_000 }).attach();
SmsEasysendsms.configure(SMS_EASYSENDSMS_CONFIG); // `main`, SMS_EASYSENDSMS_*
```

| Option          | `SMS_EASYSENDSMS_*` | Default                           | What it is                                                                                                   |
| --------------- | ------------------- | --------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| `apiKey`        | `API_KEY`           | required                          | the API key of the account, sent as the header `apikey`                                                      |
| `from`          | `FROM`              | none                              | the sender of the messages that give none; EasySendSMS needs one for every message                           |
| `baseUrl`       | `BASE_URL`          | `https://restapi.easysendsms.app` | the address of the API: a proxy, a test                                                                      |
| `reportSecret`  | `REPORT_SECRET`     | none                              | the secret of the address of the delivery reports (`?secret=`), checked by `report`                          |
| `insecure`      | `INSECURE_REASON`   | none                              | `{ reason }`: the exception from the transport policy of `@leyyo/core` for an `http://` baseUrl off loopback |
| `callTimeoutMs` | `CALL_TIMEOUT_MS`   | 1 minute                          | one send; also the client's limit; `0` for none                                                              |
| `eager`         | `EAGER`             | off                               | open the connection at start, not on its first send; `SMS_EAGER` wins over it                                |

An `http://` `baseUrl` off loopback is refused when the connection is attached, or at start for a
config (`leyyo.core.transport.refused`), not on its first call; `insecure: { reason }`
(`SMS_EASYSENDSMS_INSECURE_REASON`) or the trusted network of the deployment
(`TRANSPORT_TRUSTED_HOSTS`) lets it through; loopback needs neither.

`apiKey` and `baseUrl` are sealed, `apiKey` and `reportSecret` secret. A missing or empty key stops
the connect (`leyyo.sms.easysendsms.missing-credentials`). The client sends no correlation id, no
baggage and no `Authorization`; the key goes only in its header. `connectTimeoutMs` is not used:
opening makes no call.

> Written from the provider's documentation and not tried on a real account yet: send one real
> message before you rely on it.

## How it sends

- **Connect** makes no call. **`ping`** reads the balance (`GET /v1/rest/sms/balance`), which proves
  the key and sends nothing. EasySendSMS takes 2 of these calls per minute; a `429` proves that the
  API answers, so `ping` passes on it.
- **One call per recipient**, at most 4 at a time (`deliverEach`). The API takes up to 30 numbers in
  one call, but its answer names no number and the docs do not promise the order, so one call each is
  the only way to know who was refused. EasySendSMS allows 30 sends per second and account.
- **JSON body**: `from`, `to` (E.164 without `+`), `text`, `type` (`1` for a UCS-2 text, else `0`)
  and `scheduled` (`sendAt`, ISO 8601 in UTC, whole seconds, rounded up).
- **Sender**: required. An alphanumeric one of at most 11 characters, or a number; a phone number
  keeps its `+`, which EasySendSMS shows on the handset.
- **Refused before the call** (`SmsInvalidError` with the `field`):

  | What                                                         | `field`    |
  | ------------------------------------------------------------ | ---------- |
  | no sender, neither in the message nor in the options         | `from`     |
  | a `template`: the API has none                               | `template` |
  | a text of more than 5 parts (`SMS_EASYSENDSMS_MAX_SEGMENTS`) | `text`     |
  | a `validityMs`: the API has no validity                      | `validity` |

- **Dropped**: `reference` and `tags` (the API carries neither).
- **Answer**: `OK: <id>` in `messageIds` is the recipient's `messageId`; `ERR: <code>` is an error of
  that code. An answer with neither fails with `SmsProviderError` (`not-answered`) and leaves the
  recipient `unknown`: its message may have gone. `segments` is the count of the base.
- No retries (`docs/design.md`); EasySendSMS itself says not to submit again after `4008` and `4009`.

## Delivery reports

`report` reads the reports EasySendSMS posts to the callback address set under "Webhook" in the
account settings (there is no address per message), checked by the secret of that address: give
EasySendSMS the address with `?secret=<reportSecret>` (`SMS_EASYSENDSMS_REPORT_SECRET`), since it
signs no report. Use a value of its own, never the API key.

EasySendSMS checks the address with a `GET` and a `HEAD` before it takes it, and needs a `200` for
both, so the route must answer them besides `POST`. A call with the right secret and no body answers
no report instead of an error.

The body is a form: `sms_id` is the `messageId`, `msisdn` the recipient, `response` the status:
`DELIVRD` is `delivered`, `EXPIRED` `expired`, `UNDELIV` `failed`, any other `unknown`; the status is
the reason of all but `delivered`. `sent_date` has no documented time zone, so `at` is left out.

## Errors

The code first (`error`, or `ERR: <code>`; also in a `200`), then the status (`classOfStatus` of the
base). The `reason` is `easysendsms-<code>`:

| EasySendSMS code                                                                                                             | Error                    |
| ---------------------------------------------------------------------------------------------------------------------------- | ------------------------ |
| `4002`, `4003` (key), `4004` (IP address), `4005`, `4006` (inactive), `4007` (demo expired); 401, 403                        | `SmsAuthenticationError` |
| `4012` (mobile number)                                                                                                       | `SmsInvalidNumberError`  |
| `4001`, `4010`, `4011` (message), `4013`, `4014` (sender), `4016` (country or network), `4017` (scheduled time); another 4xx | `SmsRejectedError`       |
| `4015` (credits); 402, 429                                                                                                   | `SmsQuotaError`          |
| `4009`; 502, 503; not reached                                                                                                | `SmsUnavailableError`    |
| 408, 504; the client's or the call's time limit                                                                              | `SmsTimeoutError`        |
| `4008` (internal error), another code in a `200`; another 5xx; an answer without an id                                       | `SmsProviderError`       |

Relied on: the EasySendSMS docs [REST API (v1)](https://www.easysendsms.com/rest-api),
[SMS Delivery Report Webhook](https://www.easysendsms.com/dlr-api) and
[Messaging Information](https://www.easysendsms.com/messaging-information), read 2026-12-28. They
give no limit for how far ahead `scheduled` may be, so the driver sets none.

## Tests

`smsSuite` and the driver's own checks run against a fake of the REST API on a local HTTP server
(`vitestKit.useHttpServer` of `@leyyo/test`) through `@leyyo/http-fetch`; no test reaches the
network.

`test/live.test.ts` sends one real SMS when these are set, and is skipped otherwise; it prints no
value:

```sh
SMS_EASYSENDSMS_API_KEY=<the API key of the account> \
SMS_EASYSENDSMS_FROM=<the sender> \
SMS_EASYSENDSMS_TEST_TO=<the recipient, E.164> \
npx vitest run test/live.test.ts
```
