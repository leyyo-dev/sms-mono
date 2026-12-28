<!-- prettier-ignore-start -->
<!-- banner:start -->
```text
 ░███████ ░█████████████  ░███████
░██       ░██   ░██   ░██░██
 ░███████ ░██   ░██   ░██ ░███████
       ░██░██   ░██   ░██       ░██
 ░███████ ░██   ░██   ░██ ░███████

░██                           ░██
░██                           ░██
░██    ░██░██    ░██    ░██░████████░███████ ░█████████████  ░███████
░██   ░██ ░██    ░██    ░██   ░██  ░██       ░██   ░██   ░██░██
░███████   ░██  ░████  ░██    ░██   ░███████ ░██   ░██   ░██ ░███████
░██   ░██   ░██░██ ░██░██     ░██         ░██░██   ░██   ░██       ░██
░██    ░██   ░███   ░███       ░████░███████ ░██   ░██   ░██ ░███████
```
<!-- banner:end -->
<!-- prettier-ignore-end -->

🟩 leyyo
🟩 sms
🟩 kwtsms
🟩 kuwait
🟩 middle-east
🟩 http
🟩 experimental

🟦 typescript

🟥 x-be-component
🟥 x-mr-child

Stability: experimental, no stability promise yet.

# @leyyo/sms-kwtsms

The [kwtSMS](https://www.kwtsms.com) driver of the Leyyo SMS senders: the JSON API
(`POST /API/send/`) of the Kuwaiti provider through `HttpClient` of `@leyyo/http`, without an SDK.
It extends `SmsBase` of `@leyyo/sms`, so it has the same `send`, setup, health check, metrics and
errors as every SMS driver. The application attaches an http-client provider (`@leyyo/http-fetch`,
`@leyyo/http-axios`).

```ts
import { FetchProvider } from '@leyyo/http-fetch';
import { SMS_KWTSMS_CONFIG, SmsKwtsms } from '@leyyo/sms-kwtsms';

FetchProvider.create().client({ timeoutMs: 30_000 }).attach();
SmsKwtsms.configure(SMS_KWTSMS_CONFIG); // `main`, SMS_KWTSMS_*
```

| Option          | `SMS_KWTSMS_*`    | Default                  | What it is                                                                                                   |
| --------------- | ----------------- | ------------------------ | ------------------------------------------------------------------------------------------------------------ |
| `username`      | `USERNAME`        | required                 | the API username, from the API information page of the account; not its login or mobile number               |
| `password`      | `PASSWORD`        | required                 | the API password, from the same page                                                                         |
| `from`          | `FROM`            | none                     | the sender id of the messages that give none, case-sensitive; kwtSMS needs one for every message             |
| `baseUrl`       | `BASE_URL`        | `https://www.kwtsms.com` | the address of the API: a proxy, a test                                                                      |
| `insecure`      | `INSECURE_REASON` | none                     | `{ reason }`: the exception from the transport policy of `@leyyo/core` for an `http://` baseUrl off loopback |
| `callTimeoutMs` | `CALL_TIMEOUT_MS` | 1 minute                 | one send; also the client's limit; `0` for none                                                              |
| `eager`         | `EAGER`           | off                      | open the connection at start, not on its first send; `SMS_EAGER` wins over it                                |

An `http://` `baseUrl` off loopback is refused when the connection is attached, or at start for a
config (`leyyo.core.transport.refused`), not on its first call; `insecure: { reason }`
(`SMS_KWTSMS_INSECURE_REASON`) or the trusted network of the deployment (`TRANSPORT_TRUSTED_HOSTS`)
lets it through; loopback needs neither.

`username`, `password` and `baseUrl` are sealed, `password` secret. A missing or empty one of the
two credentials stops the connect (`leyyo.sms.kwtsms.missing-credentials`). The client sends no
correlation id, no baggage and no `Authorization`; the credentials go only in the JSON body.
`connectTimeoutMs` is not used: opening makes no call.

> Written from the provider's documentation and not tried on a real account yet: send one real
> message before you rely on it.

## How it sends

- **Connect** makes no call. **`ping`** reads the balance (`POST /API/balance/`), which proves the
  credentials and sends nothing.
- **One recipient** goes in one call, `POST /API/send/`: `sender`, `mobile` (E.164 without `+`) and
  `message`. kwtSMS picks the encoding from the text, so there is no flag for it.
- **Several recipients** (at most 200, `SMS_KWTSMS_MAX_RECIPIENTS`) take two calls. `send` answers
  how many numbers it took and never which, so the driver asks `POST /API/validate/` first, leaves
  out the numbers it refuses, and sends to the rest in one call. When `validate` fails, nothing was
  sent and every recipient is `unsent`. One call per recipient is not used: kwtSMS takes 10 requests
  per second and IP address and blocks an address that goes well above that.
- **Sender**: required, a sender id registered in the account, at most 11 letters, digits, spaces and
  `-` (`KWT-SMS`); its case matters. `KWT-SMS` itself is for tests only: kwtSMS delays it and it does
  not reach every number.
- **Refused before the call** (`SmsInvalidError` with the `field`):

  | What                                                                                        | `field`    |
  | ------------------------------------------------------------------------------------------- | ---------- |
  | no sender, a phone number or a short code                                                   | `from`     |
  | more than 200 recipients, or numbers of more than 2500 characters together, commas included | `to`       |
  | a text of more than 7 parts (`SMS_KWTSMS_MAX_SEGMENTS`)                                     | `text`     |
  | a text with an emoji: kwtSMS refuses it, or leaves it in its queue without an error         | `text`     |
  | a `template`: the API has none                                                              | `template` |
  | a `sendAt`: the API sends at once                                                           | `send-at`  |
  | a `validityMs`: the API has no validity                                                     | `validity` |

- **Dropped**: `reference` and `tags` (the API carries neither).
- **Answer**: `msg-id` is the `batchId` and `messageId` of the send, one for all recipients. A number
  `validate` calls wrong (`ER`) is refused with `kwtsms-ERR025`, one without a route (`NR`, a country
  not activated in the account) with `kwtsms-ERR026`. An answer without a `msg-id`, or with another
  count of `numbers` than were sent, fails with `SmsProviderError` (`not-answered`): some messages
  went and nobody knows whose, so every recipient is `unknown`.
- **Parts**: `segments` is the count of the base; `points-charged` is credits for the whole call.
- **Test mode**: the driver never sends `test`. With "Test mode" on in the account, kwtSMS takes every
  message and delivers none.
- No retries (`docs/design.md`).

## Delivery reports

None: `report` is not supported. kwtSMS calls no address; it only answers when asked
(`POST /API/dlr/`, usually ready a day after the send), and for Kuwaiti numbers it has no reports at all.

## Errors

The `code` of the answer first (also in a `200`), then the status (`classOfStatus` of the base). The
`reason` is `kwtsms-<code>`:

| kwtSMS code                                                                                                                                                                           | Error                    |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------ |
| `ERR001` (API off), `ERR003` (credentials), `ERR004` (no API access), `ERR024` (IP address), `ERR037` (HTTPS); 401, 403                                                               | `SmsAuthenticationError` |
| `ERR006`, `ERR025` (no valid number)                                                                                                                                                  | `SmsInvalidNumberError`  |
| `ERR002`, `ERR007`, `ERR008` (sender banned), `ERR009`, `ERR012` (too long), `ERR026` (country), `ERR027` (HTML), `ERR031` (language), `ERR032` (spam), `ERR036` (emoji); another 4xx | `SmsRejectedError`       |
| `ERR010`, `ERR011` (balance), `ERR013` (1000 messages in the queue), `ERR028` (same number too soon), `ERR035` (daily international limit); 429                                       | `SmsQuotaError`          |
| 502, 503; not reached                                                                                                                                                                 | `SmsUnavailableError`    |
| 408, 504; the client's or the call's time limit                                                                                                                                       | `SmsTimeoutError`        |
| another code in a `200`; another 5xx; an answer that is not `OK`                                                                                                                      | `SmsProviderError`       |

`ERR028` refuses the whole call when one of its numbers got a message too recently (with "Duplicate
SMS protection" on in the account), so all of them are `unsent`.

Relied on: the [kwtSMS API documentation](https://www.kwtsms.com/api-documentation.html) (the address
of its v4.1 PDF answers this page now), the
[reference for agents](https://www.kwtsms.com/llms-full.txt) (sender ids, parts) and the README of
kwtSMS's own [JavaScript client](https://github.com/kwtsms/kwtsms-js) (`ERR028` and a whole call),
read 2026-12-28. They do not say what `send` does with a list of which some numbers are wrong; the
`validate` call and the check of `numbers` are the driver's answer to that.

## Tests

`smsSuite` and the driver's own checks run against a fake of the API on a local HTTP server
(`vitestKit.useHttpServer` of `@leyyo/test`) through `@leyyo/http-fetch`; no test reaches the
network. The Kuwaiti numbers of the tests (`+965 9000 xxxx`) are made up.

`test/live.test.ts` sends one real SMS when these are set, and is skipped otherwise; it prints no
value:

```sh
SMS_KWTSMS_USERNAME=<the API username> \
SMS_KWTSMS_PASSWORD=<the API password> \
SMS_KWTSMS_FROM=<the sender id> \
SMS_KWTSMS_TEST_TO=<the recipient, E.164> \
npx vitest run test/live.test.ts
```
