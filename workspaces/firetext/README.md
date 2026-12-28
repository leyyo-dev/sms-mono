<!-- prettier-ignore-start -->
<!-- banner:start -->
```text
 ░███████ ░█████████████  ░███████
░██       ░██   ░██   ░██░██
 ░███████ ░██   ░██   ░██ ░███████
       ░██░██   ░██   ░██       ░██
 ░███████ ░██   ░██   ░██ ░███████

    ░████░██                   ░██                        ░██
   ░██                         ░██                        ░██
░████████░██░██░████░███████░████████░███████░██    ░██░████████
   ░██   ░██░███   ░██    ░██  ░██  ░██    ░██░██  ░██    ░██
   ░██   ░██░██    ░█████████  ░██  ░█████████ ░█████     ░██
   ░██   ░██░██    ░██         ░██  ░██       ░██  ░██    ░██
   ░██   ░██░██     ░███████    ░████░███████░██    ░██    ░████
```
<!-- banner:end -->
<!-- prettier-ignore-end -->

🟩 leyyo
🟩 sms
🟩 firetext
🟩 united-kingdom
🟩 europe
🟩 http
🟩 experimental

🟦 typescript

🟥 x-be-component
🟥 x-mr-child

Stability: experimental, no stability promise yet.

# @leyyo/sms-firetext

The [FireText](https://www.firetext.co.uk) driver of the Leyyo SMS senders: the SMS API
(`POST /api/sendsms`) of the UK provider through `HttpClient` of `@leyyo/http`, without an SDK. It
extends `SmsBase` of `@leyyo/sms`, so it has the same `send`, setup, health check, metrics and
errors as every SMS driver. The application attaches an http-client provider
(`@leyyo/http-fetch`, `@leyyo/http-axios`).

```ts
import { FetchProvider } from '@leyyo/http-fetch';
import { SMS_FIRETEXT_CONFIG, SmsFiretext } from '@leyyo/sms-firetext';

FetchProvider.create().client({ timeoutMs: 30_000 }).attach();
SmsFiretext.configure(SMS_FIRETEXT_CONFIG); // `main`, SMS_FIRETEXT_*
```

| Option          | `SMS_FIRETEXT_*`  | Default                          | What it is                                                                                                   |
| --------------- | ----------------- | -------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| `apiKey`        | `API_KEY`         | required                         | the API key of the account ("Settings > API"), sent as `apiKey` in the form body                             |
| `from`          | `FROM`            | none                             | the sender of the messages that give none: 3 to 11 letters and digits; FireText needs one                    |
| `subaccount`    | `SUBACCOUNT`      | the main account                 | `subaccount`: the id of the sub-account the messages go through                                              |
| `receiptUrl`    | `RECEIPT_URL`     | the account's address            | `receipt`: where the delivery receipts of the messages go, with `?secret=<reportSecret>`                     |
| `reportSecret`  | `REPORT_SECRET`   | none                             | the secret of the address of the delivery receipts (`?secret=`), checked by `report`                         |
| `baseUrl`       | `BASE_URL`        | `https://www.firetext.co.uk/api` | the address of the API: a proxy, a test                                                                      |
| `insecure`      | `INSECURE_REASON` | none                             | `{ reason }`: the exception from the transport policy of `@leyyo/core` for an `http://` baseUrl off loopback |
| `callTimeoutMs` | `CALL_TIMEOUT_MS` | 1 minute                         | one send; also the client's limit; `0` for none                                                              |
| `eager`         | `EAGER`           | off                              | open the connection at start, not on its first send; `SMS_EAGER` wins over it                                |

An `http://` `baseUrl` off loopback is refused when the connection is attached, or at start for a
config (`leyyo.core.transport.refused`), not on its first call; `insecure: { reason }`
(`SMS_FIRETEXT_INSECURE_REASON`) or the trusted network of the deployment
(`TRANSPORT_TRUSTED_HOSTS`) lets it through; loopback needs neither.

`apiKey` and `baseUrl` are sealed, `apiKey`, `receiptUrl` and `reportSecret` secret. A missing or
empty key stops the connect (`leyyo.sms.firetext.missing-credentials`). FireText also takes the key
in the address, and a user name with a password; the driver uses only the key, and only in the
body, so it is in no URL. The client sends no correlation id, no baggage and no `Authorization`.
`connectTimeoutMs` is not used: opening makes no call.

> Written from the provider's documentation and not tried on a real account yet: send one real
> message before you rely on it.

## How it sends

- **Connect** makes no call. **`ping`** reads the credit of the account (`/credit`), which proves
  the key and the sub-account and sends nothing.
- **One call per recipient**, at most 4 at a time (`deliverEach`). FireText takes up to 50 numbers
  in one call but answers one status for all of them, and does not say whether code 2 ("destination
  number(s) error") stops the other numbers; one call per number tells who got the message.
- **Form body**: `apiKey`, `to` (without `+`), `from`, `message`, `unicode` (`1` when the text needs
  UCS-2, else `0`), `reference`, `receipt` and `subaccount` from the options.
- **Message id**: FireText's receipts carry no id of the message, only its `reference`. So the
  driver gives every message a reference of its own (32 hex digits), which is the `messageId` of the
  recipient and of its receipts. The id FireText answers in the header `X-Message` is not kept.
- **Sender**: letters and digits. A UK number goes from its `0` (`+447700900123` →
  `07700900123`), since FireText takes at most 11 characters; another number goes without `+` when
  its digits fit. The docs show no number as a sender, so test it with the account first.
- **Template**: `template: { id }` is the API ID of a text stored at FireText, sent as `template`
  with `unicode=2` (FireText finds the encoding). The docs name no values for it.
- **Refused before the call** (`SmsInvalidError` with the `field`):

  | What                                                                                                 | `field`    |
  | ---------------------------------------------------------------------------------------------------- | ---------- |
  | a `template` with `data`: a stored text takes no values                                              | `template` |
  | a text over 612 characters (`SMS_FIRETEXT_MAX_TEXT`; `€` and other extension characters count twice) | `text`     |
  | no sender, or one that is not 3 to 11 letters and digits (a space, a longer number)                  | `from`     |
  | a `sendAt`: `schedule` has no time zone and the docs name none, so it could go an hour off           | `send-at`  |
  | a `validityMs`: `expires` ends a repeated message, a single one has no validity                      | `validity` |

- **Dropped**: the caller's `reference` (the field holds the driver's) and `tags`.
- **Parts**: the count of the base. FireText counts 66 characters in each part of a long Unicode
  text, the base 67, so FireText may bill one part more. The credits of its answer are not used: the
  docs do not say how many a part costs.
- An answer is a success only when it starts with `0:`; anything else fails the send.
- No retries (`docs/design.md`).

## Delivery reports

`report` reads the delivery receipts FireText posts (`mobile`, `status`, `reference`, `time`) to
`receiptUrl`, or to the address of the account's API settings. FireText signs no receipt, so it is
checked by the secret of its address: give FireText the address with `?secret=<reportSecret>`
(`SMS_FIRETEXT_REPORT_SECRET`). The `messageId` is `reference`; a receipt without one (a message
sent from the panel) gives no report. `time` has no documented time zone, so `at` is left out.

`0` (delivered) is `delivered`, `1` (declined) `rejected`, `2` (undelivered, pending with the
network) `sent`, any other `unknown`; the status is the reason of the ones not on their way.

## Errors

The status the answer starts with first (also in a `200`), then the HTTP status (`classOfStatus` of
the base); the `reason` is `firetext-<status>`:

| FireText status                                                                                                                   | Error                    |
| --------------------------------------------------------------------------------------------------------------------------------- | ------------------------ |
| `1` (authentication), `9` (sub-account; `2` of `/credit`); 401, 403                                                               | `SmsAuthenticationError` |
| `2` (destination numbers)                                                                                                         | `SmsInvalidNumberError`  |
| `3` (from), `4` (group), `5` (message), `6` (send time), `8` (receipt URL), `10`, `11` (repeat), `12` (message loop); another 4xx | `SmsRejectedError`       |
| `7` (credit); 429                                                                                                                 | `SmsQuotaError`          |
| 502, 503; not reached                                                                                                             | `SmsUnavailableError`    |
| 408, 504; the client's or the call's time limit                                                                                   | `SmsTimeoutError`        |
| another status in a `200`, a body without one; another 5xx                                                                        | `SmsProviderError`       |

Relied on: the [FireText API documentation](https://www.firetext.co.uk/docs) ("Send SMS", "Credit",
"Delivery receipts"), read 2026-12-28. It documents no HTTP statuses, no rate limit, no time zone of
`schedule` and `time`, and no signature of the receipts.

## Tests

`smsSuite` and the driver's own checks run against a fake of the HTTP API on a local HTTP server
(`vitestKit.useHttpServer` of `@leyyo/test`) through `@leyyo/http-fetch`; no test reaches the
network.

`test/live.test.ts` sends one real SMS when these are set, and is skipped otherwise; it prints no
value:

```sh
SMS_FIRETEXT_API_KEY=<the API key of the account> \
SMS_FIRETEXT_FROM=<the sender, 3 to 11 letters and digits> \
SMS_FIRETEXT_TEST_TO=<the recipient, E.164> \
npx vitest run test/live.test.ts
```
