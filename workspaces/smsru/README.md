<!-- prettier-ignore-start -->
<!-- banner:start -->
```text
 ░███████ ░█████████████  ░███████
░██       ░██   ░██   ░██░██
 ░███████ ░██   ░██   ░██ ░███████
       ░██░██   ░██   ░██       ░██
 ░███████ ░██   ░██   ░██ ░███████

 ░███████ ░█████████████  ░███████ ░██░████░██    ░██
░██       ░██   ░██   ░██░██       ░███    ░██    ░██
 ░███████ ░██   ░██   ░██ ░███████ ░██     ░██    ░██
       ░██░██   ░██   ░██       ░██░██     ░██   ░███
 ░███████ ░██   ░██   ░██ ░███████ ░██      ░█████░██
```
<!-- banner:end -->
<!-- prettier-ignore-end -->

🟩 leyyo
🟩 sms
🟩 smsru
🟩 russia
🟩 http
🟩 experimental

🟦 typescript

🟥 x-be-component
🟥 x-mr-child

Stability: experimental, no stability promise yet.

# @leyyo/sms-smsru

The [SMS.ru](https://sms.ru) driver of the Leyyo SMS senders: `POST /sms/send` of its HTTP API
through `HttpClient` of `@leyyo/http`, the `api_id` of the account in the form body (never in the
address). It extends `SmsBase` of `@leyyo/sms`, so it has the same `send`, setup, health check,
metrics and errors as every SMS driver. The application attaches an http-client provider
(`@leyyo/http-fetch`, `@leyyo/http-axios`).

```ts
import { FetchProvider } from '@leyyo/http-fetch';
import { SMS_SMSRU_CONFIG, SmsSmsru } from '@leyyo/sms-smsru';

FetchProvider.create().client({ timeoutMs: 30_000 }).attach();
SmsSmsru.configure(SMS_SMSRU_CONFIG); // `main`, SMS_SMSRU_*
```

| Option          | `SMS_SMSRU_*`     | Default               | What it is                                                                                                   |
| --------------- | ----------------- | --------------------- | ------------------------------------------------------------------------------------------------------------ |
| `apiId`         | `API_ID`          | required              | the `api_id` of the account (the main page of its personal account), sent in the form body of every call     |
| `baseUrl`       | `BASE_URL`        | `https://sms.ru`      | the address of the API: a proxy or a test                                                                    |
| `reportSecret`  | `REPORT_SECRET`   | none                  | the secret of the address of the delivery reports (`?secret=`), checked by `report`                          |
| `insecure`      | `INSECURE_REASON` | none                  | `{ reason }`: the exception from the transport policy of `@leyyo/core` for an `http://` baseUrl off loopback |
| `from`          | `FROM`            | the account's default | the sender of the messages that give none: a sender name approved by SMS.ru                                  |
| `callTimeoutMs` | `CALL_TIMEOUT_MS` | 1 minute              | one send; also the client's limit; `0` for none                                                              |
| `eager`         | `EAGER`           | off                   | open the connection at start, not on its first send; `SMS_EAGER` wins over it                                |

An `http://` `baseUrl` off loopback is refused when the connection is attached, or at start for a
config (`leyyo.core.transport.refused`), not on its first call; `insecure: { reason }`
(`SMS_SMSRU_INSECURE_REASON`) or the trusted network of the deployment (`TRANSPORT_TRUSTED_HOSTS`)
lets it through; loopback needs neither.

`apiId` and `baseUrl` are sealed, `apiId` and `reportSecret` secret. A missing or empty `api_id`
stops the connect (`leyyo.sms.smsru.missing-api-id`). The `login` / `password` sign-in of the API
is not used. The client sends no correlation id and no baggage. `connectTimeoutMs` is not used:
opening makes no call.

## How it sends

- **Connect** makes no call. **`ping`** checks the `api_id` (`POST /auth/check`), which sends
  nothing and costs nothing.
- **One request per message**: `to` holds every recipient, comma separated, at most 100
  (`SMS_SMSRU_MAX_RECIPIENTS`).
- **Form body** (`application/x-www-form-urlencoded`, `POST`, so the `api_id` stays out of the
  address and its logs): `api_id`, `json=1`, `to`, `msg`, `from` (the sender; SMS.ru takes only
  approved sender names and sends from the account's default without one), `time` (`sendAt`, a
  UNIX time in seconds), `ttl` (`validityMs` in whole minutes, rounded up; SMS.ru refunds no
  message left undelivered within it).
- **Numbers**: E.164 without the `+`; a numeric sender without the `+` too.
- **Not used**: `daytime`, `translit`, `test`, `partner_id`, `ip` and the `to[number]=text` form of
  a different text per number.
- **Refused before the call** (`SmsInvalidError` with the `field`):

  | What                                                                | `field`    |
  | ------------------------------------------------------------------- | ---------- |
  | a `template`: SMS.ru matches its templates by the text, takes no id | `template` |
  | a text of more than 8 parts (error 205)                             | `text`     |
  | more than 100 recipients                                            | `to`       |
  | a `validityMs` under 1 minute or above 1440 minutes (`ttl`)         | `validity` |
  | a `sendAt` more than 60 days ahead (2 months, error 208)            | `send-at`  |

- **Dropped**: `reference` and `tags` (the API keeps neither).
- **Answer** (`json=1`): `status` `OK` with `sms`, a result per number: `OK` with its `sms_id`
  (the recipient's `messageId`), or `ERROR` with its `status_code`, the recipient's `reason`. A
  number SMS.ru left out of `sms` is refused with `202`. When every recipient is refused the send
  fails with the class of the first one's code. A `status` other than `OK` fails the send by its
  `status_code`; an answer without `sms` (or that is no JSON) fails with `SmsProviderError`.
  SMS.ru gives no id of the whole send, so the send's `messageId` is the first recipient's. The
  answer gives no parts per recipient, so results carry no `segments`.
- No retries (`docs/design.md`).

## Delivery reports

`report` reads the callback of SMS.ru (the handler address added with `callback/add`, which
must start with `https://`), checked by the secret of its address: add the address with
`?secret=<reportSecret>` (`SMS_SMSRU_REPORT_SECRET`), since SMS.ru signs no callback. The callback
is a `POST` form with `data[0]`, `data[1]`, ... (or `data[]`), each one event as lines: its kind,
the `sms_id`, the status code and a UNIX time. Only `sms_status` events are read; others (the
call checks) are skipped. The `messageId` is the `sms_id`; `at` is the time when it is given.
`100` is `queued`, `101` and `102` `sent`, `103` and `110` `delivered`, `104` `expired`, `105`,
`106` and `107` `failed`, `108` and `150` `rejected`, `-1` and any other `unknown`; the code is
the reason of the ones not on their way. The address answers `100`, or SMS.ru calls it again; the
application writes that answer. Without a callback, `POST /sms/status` gives the status of up to
100 `sms_id`s; the driver does not call it.

## Errors

The `status_code` of the answer first, also in a `200`, then the HTTP status (`classOfStatus` of
the base):

| SMS.ru code                                                                                                                                                | Error                    |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------ |
| `200`, `300`, `301`, `302` (the `api_id` or the account), `204` (the operator not enabled for the sender), `221` (an alphanumeric sender needed); 401, 403 | `SmsAuthenticationError` |
| `202` (a wrong number, or no route)                                                                                                                        | `SmsInvalidNumberError`  |
| `203`, `205`, `207`, `208`, `209`, `210`, `211`, `212`, `213`, `214`, `215`, `216`, `217`, `218`, `222`, `507`, `550`; another 4xx                         | `SmsRejectedError`       |
| `201` (funds), `206` (the daily limit), `230`, `231`, `232`, `233`, `501` to `506`, `508`, `509`; 429                                                      | `SmsQuotaError`          |
| `220`; 502, 503; not reached                                                                                                                               | `SmsUnavailableError`    |
| 408, 504; the client's or the call's time limit                                                                                                            | `SmsTimeoutError`        |
| `500`, another code in a `200`; another 5xx; an answer without `sms`                                                                                       | `SmsProviderError`       |

Relied on (in Russian): [Отправить СМС](https://sms.ru/api/send) and
[its new page](https://sms.ru/docs/api/api_group_sms/send) (`POST /sms/send`, its parameters, the
JSON answer, the codes, up to 100 numbers, `time` up to 2 months, `ttl` 1 to 1440 minutes, 8 parts),
[Проверить статус](https://sms.ru/api/status) (`sms/status`, the status codes),
[Проверить api_id](https://sms.ru/api/auth_check) (`auth/check`) and
[Добавить callback обработчик](https://sms.ru/api/callback_add) (`callback/add`), read
2026-12-18. The public pages do not describe the body of a callback; its form (`data[]` entries of
lines starting with `sms_status`, answered with `100`) is taken from the handlers that use it, such
as the SMS.ru callback of Bitrix's `messageservice` module, and its fourth line (the time) is read
only when it is a positive number. The docs give no HTTP status for an error answer, so a code is
read from a body of any status; error 213 says 5000 numbers while `to` says 100, and the driver
takes 100.

## Tests

`smsSuite` and the driver's own checks run against a fake of the HTTP API on a local HTTP server
(`vitestKit.useHttpServer` of `@leyyo/test`) through `@leyyo/http-fetch`; no test reaches the
network.

`test/live.test.ts` sends one real SMS when these are set, and is skipped otherwise; it prints no
value:

```sh
SMS_SMSRU_API_ID=<the api_id of the account> \
SMS_SMSRU_TEST_TO=<the recipient, E.164> \
npx vitest run test/live.test.ts
```

`SMS_SMSRU_FROM` sets the sender name (an approved one of the account).
