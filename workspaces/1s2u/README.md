<!-- prettier-ignore-start -->
<!-- banner:start -->
```text
                                    ░██            ░██████
                                  ░████           ░██   ░██
 ░███████ ░█████████████  ░███████  ░██  ░███████       ░██░██    ░██
░██       ░██   ░██   ░██░██░██████ ░██ ░██         ░█████ ░██    ░██
 ░███████ ░██   ░██   ░██ ░███████  ░██  ░███████  ░██     ░██    ░██
       ░██░██   ░██   ░██       ░██ ░██        ░██░██      ░██   ░███
 ░███████ ░██   ░██   ░██ ░███████░██████░███████ ░████████ ░█████░██
```
<!-- banner:end -->
<!-- prettier-ignore-end -->

🟩 leyyo
🟩 sms
🟩 1s2u
🟩 global
🟩 http
🟩 experimental

🟦 typescript

🟥 x-be-component
🟥 x-mr-child

Stability: experimental, no stability promise yet.

# @leyyo/sms-1s2u

The [1s2u](https://1s2u.com) driver of the Leyyo SMS senders: `POST /bulksms` of its SMS API (3.0)
through `HttpClient` of `@leyyo/http`, without an SDK, the username and password of the account in
the form body. It extends `SmsBase` of `@leyyo/sms`, so it has the same `send`, setup, health check,
metrics and errors as every SMS driver. The application attaches an http-client provider
(`@leyyo/http-fetch`, `@leyyo/http-axios`).

```ts
import { FetchProvider } from '@leyyo/http-fetch';
import { SMS_1S2U_CONFIG, Sms1s2u } from '@leyyo/sms-1s2u';

FetchProvider.create().client({ timeoutMs: 60_000 }).attach();
Sms1s2u.configure(SMS_1S2U_CONFIG); // `main`, SMS_1S2U_*
```

| Option          | `SMS_1S2U_*`      | Default               | What it is                                                                                                   |
| --------------- | ----------------- | --------------------- | ------------------------------------------------------------------------------------------------------------ |
| `username`      | `USERNAME`        | required              | the username of the account                                                                                  |
| `password`      | `PASSWORD`        | required              | the password of the account                                                                                  |
| `from`          | `FROM`            | none                  | the sender of the messages that give none; 1s2u needs one                                                    |
| `reportSecret`  | `REPORT_SECRET`   | none                  | the secret of the webhook address (`?secret=`), checked by `report`                                          |
| `baseUrl`       | `BASE_URL`        | `https://api.1s2u.io` | the address of the API: a proxy, a test                                                                      |
| `insecure`      | `INSECURE_REASON` | none                  | `{ reason }`: the exception from the transport policy of `@leyyo/core` for an `http://` baseUrl off loopback |
| `callTimeoutMs` | `CALL_TIMEOUT_MS` | 1 minute              | one send, to all its recipients; also the client's limit; `0` for none                                       |
| `eager`         | `EAGER`           | off                   | open the connection at start, not on its first send; `SMS_EAGER` wins over it                                |

An `http://` `baseUrl` off loopback is refused when the connection is attached, or at start for a
config (`leyyo.core.transport.refused`), not on its first call; `insecure: { reason }`
(`SMS_1S2U_INSECURE_REASON`) or the trusted network of the deployment (`TRANSPORT_TRUSTED_HOSTS`)
lets it through; loopback needs neither.

`username`, `password` and `baseUrl` are sealed, `password` and `reportSecret` secret. A missing or
empty username or password stops the connect (`leyyo.sms.sms-1s2u.missing-credentials`; a part of a
key and of an FQN never starts with a digit, so this package's are `leyyo.sms.sms-1s2u.*`). The
credentials go only in the body, never in an address. The client sends no correlation id and no
baggage. `connectTimeoutMs` is not used: opening makes no call.

> Written from the provider's documentation and not tried on a real account yet: send one real
> message before you rely on it.

## How it sends

- **Connect** makes no call, and neither does **`ping`**: 1s2u has a balance query, but its section
  limits it to 2 a minute per account, fewer than a health check makes. Wrong credentials show on the
  first send.
- **One call per recipient**, four at a time: 1s2u takes up to 30 numbers per call, but documents
  the answer of one number only, so the outcome of each could not be told. Its limit is 30 requests
  per second per account (HTTP 429). A refused number is a refused result with its code; an error of
  the account stops the send, and the error says what became of each recipient.
- **Form body**: `username`, `password`, `mno` (the number without `+`), `sid` (the sender), `mt` and
  `msg`.
- **Encoding**: a text of ASCII characters in the GSM alphabet goes as it is with `mt=0`. Any other
  goes with `mt=1`, as UTF-16 in hexadecimal: 1s2u asks for it for every language other than
  English, so also for letters the GSM alphabet has (`é`, `ñ`, `£`), and such a text counts 70
  characters in one part, 67 in each of several. `segments` counts what is sent.
- **Sender**: an alphanumeric one of at most 11 characters, a short code, or a phone number, whose
  `+` is kept so the handset shows it.
- **Refused before the call** (`SmsInvalidError` with the `field`): the API has no field for the
  last three.

  | What                                                                               | `field`    |
  | ---------------------------------------------------------------------------------- | ---------- |
  | a message without a sender                                                         | `from`     |
  | a text of more than 5 parts (`SMS_1S2U_MAX_PARTS`): 765 characters, 335 in Unicode | `text`     |
  | a `template`                                                                       | `template` |
  | a `sendAt`                                                                         | `send-at`  |
  | a `validityMs`                                                                     | `validity` |

- **Dropped**: `reference` and `tags`.
- **Answer**: a plain text, `OK: <id>`, whose id is the `messageId` of the recipient's result, or an
  error code. Anything else fails with `SmsProviderError`, its recipient `unknown`: the message may
  have gone, so do not send it again blindly.
- No retries (`retry: false`).

## Delivery reports

`report` reads the delivery reports 1s2u posts to the webhook address set under "Webhook" in the
settings of the account, checked by the secret of that address: give 1s2u the address with
`?secret=<reportSecret>` (`SMS_1S2U_REPORT_SECRET`), since it signs no report. Before it takes the
address, 1s2u calls it with `GET` and `HEAD` and wants a `200`: the application adds a route for
them beside the one that reads the reports.

A report has `msisdn`, `source`, `sms_id`, `sent_date` and `response`; a multipart form (as in the
samples of the documentation), a url-encoded one and a JSON object are read. `sms_id` is the
`messageId`, `msisdn` the `to`. `sent_date` has no documented form or time zone, so `at` is left
out. `DELIVRD` is `delivered`, `UNDELIV` `failed`, `EXPIRED` `expired`, any other `unknown`; the
status is the reason of the ones not delivered. A report without `sms_id` gives none.

## Errors

The code of the answer first (with a `200`), then the status (`classOfStatus` of the base); the code
is the `reason`. `00`, `000` and `0000` are three different codes:

| 1s2u                                                                                                                               | Error                    |
| ---------------------------------------------------------------------------------------------------------------------------------- | ------------------------ |
| `00` (username, password, an expired trial); 401, 403                                                                              | `SmsAuthenticationError` |
| `0020` (credits); 429                                                                                                              | `SmsQuotaError`          |
| `0041` (the number), `0042` (a network that is not supported or activated)                                                         | `SmsInvalidNumberError`  |
| `000` (a missing parameter), `0030` (the sender), `0050` (the text), `0051` (the type), `0060` (the submission limit); another 4xx | `SmsRejectedError`       |
| `0000` (the service is down); 502, 503; 1s2u not reached                                                                           | `SmsUnavailableError`    |
| 408, 504; the client's or the call's time limit                                                                                    | `SmsTimeoutError`        |
| any other code or answer; another 5xx                                                                                              | `SmsProviderError`       |

Relied on: [1s2u's developer page](https://1s2u.com/sms-developers), read 2026-12-28. Left open by
it:

- the answer to several numbers, so each goes in its own call;
- the exact form of an error: it says `ERROR` "as an error code", so a code alone and one after
  `ERROR` are both read;
- whether the id of the answer is the `sms_id` of the reports; the driver takes it to be. Check it
  on your account before you tie reports to sends;
- the content type of the reports;
- whether the limit of 2 balance queries a minute is the balance's (its section says "HLR API").

Its Unicode sample misses the leading `0` of its first character; the driver sends four digits for
each.

## Tests

`smsSuite` and the driver's own checks run against a fake of the SMS API on a local HTTP server
(`vitestKit.useHttpServer` of `@leyyo/test`) through `@leyyo/http-fetch`; no test reaches the
network.

`test/live.test.ts` sends one real SMS when these are set, and is skipped otherwise; it prints no
value:

```sh
SMS_1S2U_USERNAME=<the username of the account> \
SMS_1S2U_PASSWORD=<the password of the account> \
SMS_1S2U_FROM=<the sender> \
SMS_1S2U_TEST_TO=<the recipient, E.164> \
npx vitest run test/live.test.ts
```
