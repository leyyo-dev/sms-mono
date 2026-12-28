<!-- prettier-ignore-start -->
<!-- banner:start -->
```text
.d8888b  88888b.d88b.  .d8888b
88K      888 "888 "88b 88K
"Y8888b. 888  888  888 "Y8888b.
     X88 888  888  888      X88
 88888P' 888  888  888  88888P'

         888                                          888          888               888
         888                                          888          888               888
         888                                          888          888               888
 .d8888b 88888b.   .d88b.   8888b.  88888b.   .d88b.  888  .d88b.  88888b.   8888b.  888 .d8888b  88888b.d88b.  .d8888b
d88P"    888 "88b d8P  Y8b     "88b 888 "88b d88P"88b 888 d88""88b 888 "88b     "88b 888 88K      888 "888 "88b 88K
888      888  888 88888888 .d888888 888  888 888  888 888 888  888 888  888 .d888888 888 "Y8888b. 888  888  888 "Y8888b.
Y88b.    888  888 Y8b.     888  888 888 d88P Y88b 888 888 Y88..88P 888 d88P 888  888 888      X88 888  888  888      X88
 "Y8888P 888  888  "Y8888  "Y888888 88888P"   "Y88888 888  "Y88P"  88888P"  "Y888888 888  88888P' 888  888  888  88888P'
                                    888           888
                                    888      Y8b d88P
                                    888       "Y88P"
```
<!-- banner:end -->
<!-- prettier-ignore-end -->

🟩 leyyo
🟩 sms
🟩 cheapglobalsms
🟩 nigeria
🟩 global
🟩 http
🟩 experimental

🟦 typescript

🟥 x-be-component
🟥 x-mr-child

Stability: experimental, no stability promise yet.

# @leyyo/sms-cheapglobalsms

The [CheapGlobalSMS](https://cheapglobalsms.com) driver of the Leyyo SMS senders: `send_sms` of its
HTTP API v1 (`POST /api_v1/`) through `HttpClient` of `@leyyo/http`, without an SDK, the name and
the password of a sub-account in the form body. It extends `SmsBase` of `@leyyo/sms`, so it has the same `send`, setup, health
check, metrics and errors as every SMS driver. The application attaches an http-client provider
(`@leyyo/http-fetch`, `@leyyo/http-axios`).

```ts
import { FetchProvider } from '@leyyo/http-fetch';
import { SMS_CHEAPGLOBALSMS_CONFIG, SmsCheapglobalsms } from '@leyyo/sms-cheapglobalsms';

FetchProvider.create().client({ timeoutMs: 30_000 }).attach();
SmsCheapglobalsms.configure(SMS_CHEAPGLOBALSMS_CONFIG); // `main`, SMS_CHEAPGLOBALSMS_*
```

| Option          | `SMS_CHEAPGLOBALSMS_*` | Default                      | What it is                                                                                                   |
| --------------- | ---------------------- | ---------------------------- | ------------------------------------------------------------------------------------------------------------ |
| `subAccount`    | `SUB_ACCOUNT`          | required                     | `sub_account`: the name of the sub-account (`001_velo`)                                                      |
| `password`      | `PASSWORD`             | required                     | `sub_account_pass`: the password of the sub-account                                                          |
| `from`          | `FROM`                 | the sub-account's sender     | the sender of the messages that give none                                                                    |
| `route`         | `ROUTE`                | CheapGlobalSMS's (`optimal`) | `optimal` (0), `priority` (1, priority delivery) or `best-pricing` (2)                                       |
| `callbackUrl`   | `CALLBACK_URL`         | none                         | `callback_url`: where CheapGlobalSMS posts the delivery reports, with `?secret=...` in it                    |
| `reportSecret`  | `REPORT_SECRET`        | none                         | the secret of the callback address (`?secret=...`), checked by `report`                                      |
| `baseUrl`       | `BASE_URL`             | `https://cheapglobalsms.com` | the address of the API: a proxy, a test                                                                      |
| `insecure`      | `INSECURE_REASON`      | none                         | `{ reason }`: the exception from the transport policy of `@leyyo/core` for an `http://` baseUrl off loopback |
| `callTimeoutMs` | `CALL_TIMEOUT_MS`      | 1 minute                     | one send; also the client's limit; `0` for none                                                              |
| `eager`         | `EAGER`                | off                          | open the connection at start, not on its first send; `SMS_EAGER` wins over it                                |

An `http://` `baseUrl` off loopback is refused when the connection is attached, or at start for a
config (`leyyo.core.transport.refused`), not on its first call; `insecure: { reason }`
(`SMS_CHEAPGLOBALSMS_INSECURE_REASON`) or the trusted network of the deployment
(`TRANSPORT_TRUSTED_HOSTS`) lets it through; loopback needs neither.

`subAccount`, `password` and `baseUrl` are sealed, `password`, `callbackUrl` and `reportSecret`
secret. A missing or empty name or password stops the connect
(`leyyo.sms.cheapglobalsms.missing-credentials`). CheapGlobalSMS also takes the e-mail address and
the password of the main account; use a sub-account, so those stay out of the application. The API
also takes its fields in the address of a GET; the driver never sends them there. The client sends no correlation id and no baggage. `connectTimeoutMs` is not used: opening
makes no call.

> Written from the provider's documentation and not tried on a real account yet: send one real
> message before you rely on it.

## How it sends

- **Connect** makes no call. **`ping`** reads the balance of the sub-account
  (`action=account_info`), which proves the credentials and sends nothing.
- **One call per recipient** (`deliverEach`, a few side by side), although a call takes a list: a
  delivery report names no number and a list gets one `batch_id`, so the reports of a list could not
  be told apart. A send to many numbers is that many calls.
- **Form body**: `action=send_sms`, `message`, `recipients` (the number without `+`), `sender_id`,
  `route`, `unicode` (`1` for a text the base counts as UCS-2, else `0`), `callback_url`.
- **`sendAt`** goes as `send_at` (`yyyy-MM-dd HH:mm`), rounded up to the minute, on the clock of
  UTC+1 with `timezone_offset=+1`, the documented form; so the time zone of the sub-account never
  counts.
- **Message id**: with a `callbackUrl` the driver makes an id for every recipient (32 hex digits) and
  appends it to the address (`id=`), so its report finds it. Without one it is the `batch_id`, which
  ends in a second of the clock; CheapGlobalSMS does not say it is unique.
- **Refused before the call** (`SmsInvalidError` with the `field`):

  | What                                                            | `field`    |
  | --------------------------------------------------------------- | ---------- |
  | a `template`: the API has no templates                          | `template` |
  | a sender under 3 characters, or a number of more than 14 digits | `from`     |
  | a `validityMs`: the request has no validity                     | `validity` |

- **Dropped**: `reference`, `tags`.
- **Answer**: accepted when `summary` names the number (or, without a `summary`, `total` is 1), with
  `pages` as its `segments`. A `total` of 0 is a number CheapGlobalSMS could not read: refused with
  `not-parsed`. Any other answer is an `SmsProviderError` (`not-answered`), the recipient `unknown`.
- A recipient refused by itself lets the others go on; an error about the account, the balance or
  the server stops the send, and the recipients not started are `unsent`.
- No retries (`docs/design.md`): a send that timed out may have gone.

## Delivery reports

`report` reads the reports CheapGlobalSMS posts to `callbackUrl`
(`SMS_CHEAPGLOBALSMS_CALLBACK_URL`), which goes with every message. CheapGlobalSMS signs none, so the
address carries a secret, `https://<host>/<path>?secret=<reportSecret>`, compared in constant time.
The body is a form with `result`, a JSON list.

The `messageId` is the `id` of the address, else the `batch_id`. A report names no number and no
time, so `to` and `at` are left out. The reason of a failure is `info`, else `status_msg`.

| `status`                   | Status      |
| -------------------------- | ----------- |
| `2`                        | `delivered` |
| `1`                        | `sent`      |
| `0`                        | `queued`    |
| `-1`, `-4` (undeliverable) | `failed`    |
| `-2`                       | `rejected`  |
| `-3`                       | `expired`   |
| another                    | `unknown`   |

## Errors

The `error_code` of the answer first (CheapGlobalSMS sends errors as `{ error, error_code }`, also in
a `200`), then the status:

| CheapGlobalSMS code                                                                                 | Error                    |
| --------------------------------------------------------------------------------------------------- | ------------------------ |
| `1`, `2` (no name, no password), `4` (a wrong one), `5` (disabled); 401, 403                        | `SmsAuthenticationError` |
| a `total` of 0: the number could not be read                                                        | `SmsInvalidNumberError`  |
| `3`, `6`, `7`, `8`, `9` (the action or a parameter); another 4xx                                    | `SmsRejectedError`       |
| `12`, or a text "insufficient credit" or "insufficient balance"; 429                                | `SmsQuotaError`          |
| 502, 503; not reached                                                                               | `SmsUnavailableError`    |
| 408, 504; the client's or the call's time limit                                                     | `SmsTimeoutError`        |
| `10` (no record), `11` (operation failed), another code; another 5xx; an answer that cannot be read | `SmsProviderError`       |

The text counts before the code only for a missing credit: the docs list it as `12`, but their
example of a failed send shows it with the code `1`.

Relied on: [the API documentation](https://cheapglobalsms.com/docs/api), read 2026-12-28. Not
documented: the longest text, the most recipients, a rate limit, the status of errors, how far ahead
a message may be scheduled, whether `batch_id` is unique, and the meaning of `pending_review` in an
answer (such a message is taken as accepted). The docs ask for a `callback_url` that is
"url-encoded"; the driver encodes it once, as every field of the form.

## Tests

`smsSuite` and the driver's own checks run against a fake of the HTTP API on a local HTTP server
(`vitestKit.useHttpServer` of `@leyyo/test`) through `@leyyo/http-fetch`; no test reaches the
network.

`test/live.test.ts` sends one real SMS when these are set, and is skipped otherwise; it prints no
value:

```sh
SMS_CHEAPGLOBALSMS_SUB_ACCOUNT=<the name of the sub-account> \
SMS_CHEAPGLOBALSMS_PASSWORD=<its password> \
SMS_CHEAPGLOBALSMS_TEST_TO=<the recipient, E.164> \
npx vitest run test/live.test.ts
```

`SMS_CHEAPGLOBALSMS_FROM` sets the sender.
