<!-- prettier-ignore-start -->
<!-- banner:start -->
```text
 ░███████ ░█████████████  ░███████
░██       ░██   ░██   ░██░██
 ░███████ ░██   ░██   ░██ ░███████
       ░██░██   ░██   ░██       ░██
 ░███████ ░██   ░██   ░██ ░███████

                                      ░████                    ░██
                                     ░██                       ░██
 ░███████ ░█████████████  ░███████░████████░██████  ░███████░████████░███████ ░██░████
░██       ░██   ░██   ░██░██         ░██        ░██░██    ░██  ░██  ░██    ░██░███
 ░███████ ░██   ░██   ░██ ░███████   ░██   ░███████░██         ░██  ░██    ░██░██
       ░██░██   ░██   ░██       ░██  ░██  ░██   ░██░██    ░██  ░██  ░██    ░██░██
 ░███████ ░██   ░██   ░██ ░███████   ░██   ░█████░██░███████    ░████░███████ ░██
```
<!-- banner:end -->
<!-- prettier-ignore-end -->

🟩 leyyo
🟩 sms
🟩 smsfactor
🟩 france
🟩 europe
🟩 http
🟩 experimental

🟦 typescript

🟥 x-be-component
🟥 x-mr-child

Stability: experimental, no stability promise yet.

# @leyyo/sms-smsfactor

The [SMSFactor](https://www.smsfactor.com) driver of the Leyyo SMS senders: `POST /send` of its
SMS API (JSON) through `HttpClient` of `@leyyo/http`, the API token as a Bearer token. It extends
`SmsBase` of `@leyyo/sms`, so it has the same `send`, setup, health check, metrics and errors as
every SMS driver. The application attaches an http-client provider (`@leyyo/http-fetch`,
`@leyyo/http-axios`).

```ts
import { FetchProvider } from '@leyyo/http-fetch';
import { SMS_SMSFACTOR_CONFIG, SmsSmsfactor } from '@leyyo/sms-smsfactor';

FetchProvider.create().client({ timeoutMs: 30_000 }).attach();
SmsSmsfactor.configure(SMS_SMSFACTOR_CONFIG); // `main`, SMS_SMSFACTOR_*
```

| Option          | `SMS_SMSFACTOR_*` | Default                     | What it is                                                                                                   |
| --------------- | ----------------- | --------------------------- | ------------------------------------------------------------------------------------------------------------ |
| `token`         | `TOKEN`           | required                    | an API token of the account (Developers, API tokens), sent as `Authorization: Bearer <token>`                |
| `pushType`      | `PUSH_TYPE`       | SMSFactor's                 | `pushtype` of every message: `alert` (transactional) or `marketing` (promotional)                            |
| `baseUrl`       | `BASE_URL`        | `https://api.smsfactor.com` | the address of the API (a proxy, a test)                                                                     |
| `reportSecret`  | `REPORT_SECRET`   | none                        | the secret of the address of the delivery reports (`?secret=`)                                               |
| `insecure`      | `INSECURE_REASON` | none                        | `{ reason }`: the exception from the transport policy of `@leyyo/core` for an `http://` baseUrl off loopback |
| `from`          | `FROM`            | SMSFactor's number          | the sender name of the messages that give none                                                               |
| `callTimeoutMs` | `CALL_TIMEOUT_MS` | 1 minute                    | one call; also the client's limit; `0` for none                                                              |
| `eager`         | `EAGER`           | off                         | open the connection at start, not on its first send; `SMS_EAGER` wins over it                                |

An `http://` `baseUrl` off loopback is refused when the connection is attached, or at start for a
config (`leyyo.core.transport.refused`); `insecure: { reason }` (`SMS_SMSFACTOR_INSECURE_REASON`) or
the trusted network of the deployment (`TRANSPORT_TRUSTED_HOSTS`) lets it through; loopback needs
neither.

`token` and `baseUrl` are sealed. An empty token stops the connect
(`leyyo.sms.smsfactor.missing-token`). The client sends no correlation id and no baggage; it sends
`Accept: application/json`, without which SMSFactor answers XML. `connectTimeoutMs` is not used:
opening makes no call.

## How it sends

- **Connect** makes no call; **`ping`** reads the credits (`GET /credits`), which is free and
  proves the token.
- **One campaign per recipient** (`deliverEach`, `SMS_RECIPIENT_CONCURRENCY` at a time): the
  answer counts the numbers it filtered out (`invalid`, `blacklisted`, ...) but does not name them,
  so a campaign of several numbers could not tell which recipient was refused. Each recipient's
  `messageId` is the `ticket` (the campaign id) of its call; there is no `batchId`.
- **Body**: `sms.message` with `text`, `pushtype` (`pushType`), `sender` (the sender name; without
  one SMSFactor sends from its own number), `delay` (`sendAt` as `Y-m-d H:i:s` on the wall clock of
  Europe/Paris, cut to the second) and `unicode: 1` for a text outside GSM-7 (without it SMSFactor
  sends GSM-7 only); `sms.recipients.gsm` with one entry: `value` (the number in E.164 without `+`)
  and `gsmsmsid` (`reference`).
- **Refused before the call** (`SmsInvalidError` with the `field`):

  | What                                                                  | `field`    |
  | --------------------------------------------------------------------- | ---------- |
  | a phone number or a short code as sender: the API takes a sender name | `from`     |
  | a `template`: SMSFactor has none                                      | `template` |
  | a `validityMs`: the API has no validity                               | `validity` |

- **Sender names**: letters, digits and spaces only (`senderChars` is empty), up to 11 characters:
  "no special characters" in France and Switzerland. In Belgium the sender cannot be set; in
  France without one a 5-digit number is shown. A sender name stops replies.
- **Dropped**: `tags` (the API keeps none). `reference` goes as `gsmsmsid`; SMSFactor sends it
  back as `message_id` of the delivery report, which the driver does not read.
- **Answer**: `status` 1 takes the recipient; `-8` (the campaign is under moderation) too, as
  SMSFactor still sends it and asks not to send it again. A `status` 1 with `sent: 0` fails the
  recipient by the first counter above zero (its name is the `reason`, see Errors); among several
  recipients it is a refused result. An answer that is no JSON or has no known status fails with
  `SmsProviderError`.
- **Parts**: the answer gives `cost` in credits (which also depend on the country), not parts, so
  `segments` is the base's count: 160 GSM-7 characters in one part, 153 in each of more; 70 for
  Unicode.
- **Marketing**: promotional SMS (`pushType: 'marketing'`) are sent only from 8am to 8pm, Monday to
  Saturday, and need a STOP mention (the `<-stop->` tag in the text, which SMSFactor fills in).
- No retries (`docs/design.md`).

## Delivery reports

`report` reads a DLR webhook of SMSFactor (one JSON object; a list of them is read too), checked by
the secret of its address: create the webhook with the address `...?secret=<reportSecret>`
(`SMS_SMSFACTOR_REPORT_SECRET`), since SMSFactor signs no report (its posts come from
`20.216.193.64` and `20.216.200.241`). The `messageId` is `campaign_id` (the ticket of the send);
`destination` is the recipient, `date` the time. The status codes: `0` (NOT_SENT) `queued`, `1`
(SENT) `sent`, `3` (DELIVERED) `delivered`, `2` (NOT_DELIVERED) and `11` (NETWORK_ERROR) `failed`,
`12` (EXPIRED) `expired`, `4`, `5`, `6`, `7` and `9` (NOT_ALLOWED, INVALID_DESTINATION,
INVALID_SENDER, ROUTE_NOT_AVAILABLE, REJECTED) `rejected`, with the name as the reason; another
code is `unknown`.

## Errors

The `status` code of the answer first (in a `200` or in an HTTP error), then the counter that
filtered the number out, then the HTTP status (`classOfStatus` of the base):

| SMSFactor                                                                                                                                            | Error                    |
| ---------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------ |
| `-1` (authentication); `not_allowed` (a country the account may not send to); 401, 403                                                               | `SmsAuthenticationError` |
| `invalid`, `npai` (a number that cannot receive SMS)                                                                                                 | `SmsInvalidNumberError`  |
| `-2` (XML), `-4` (scheduled date), `-5` (not found), `-6` (JSON), `-7` (data); `blacklisted`, `duplicated`, `sent: 0` without a counter; another 4xx | `SmsRejectedError`       |
| `-3` (not enough credits); `flood` (anti-flood: too many to the number in an hour), `country_limit` (the monthly limit of the country); 429          | `SmsQuotaError`          |
| 502, 503; not reached                                                                                                                                | `SmsUnavailableError`    |
| 408, 504; the client's or the call's time limit                                                                                                      | `SmsTimeoutError`        |
| `-99` (unknown) and another code; another 5xx; an answer that is no JSON                                                                             | `SmsProviderError`       |

The `reason` of the error is the code (`-3`) or the counter (`flood`).

Relied on, read 2026-12-18: [Getting started](https://dev.smsfactor.com/en/api/sms/getting-started)
(the base URL, the Bearer token, `Accept`, the status codes `1` to `-99`, the anti-flood filter),
[Send a single message](https://dev.smsfactor.com/en/api/sms/send/send-single) and
[Send a campaign](https://dev.smsfactor.com/en/api/sms/send/send-campaign) (the JSON body, `delay`
in Europe/Paris, `unicode`, `gsmsmsid`, the answer and its counters, `-8`),
[About SMS](https://dev.smsfactor.com/en/api/sms/about-sms) (sender names, parts, STOP, marketing
hours), [Credits](https://dev.smsfactor.com/en/api/sms/account/credits) (`GET /credits`) and
[Delivery report](https://dev.smsfactor.com/en/api/sms/webhook/delivery-report) (the DLR body and
its status codes). The docs give no HTTP statuses for errors, no limit of recipients, parts or
scheduling, and no length limit of `gsmsmsid`.

## Tests

`smsSuite` and the driver's own checks run against a fake of the API on a local HTTP server
(`vitestKit.useHttpServer` of `@leyyo/test`) through `@leyyo/http-fetch`; no test reaches the
network.

`test/live.test.ts` sends one real SMS when these are set, and is skipped otherwise; it prints no
value:

```sh
SMS_SMSFACTOR_TOKEN=<an API token> \
SMS_SMSFACTOR_TEST_TO=<the recipient, E.164> \
npx vitest run test/live.test.ts
```

`SMS_SMSFACTOR_FROM` sets the sender name.
