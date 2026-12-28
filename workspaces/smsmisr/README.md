<!-- prettier-ignore-start -->
<!-- banner:start -->
```text
 ░███████ ░█████████████  ░███████
░██       ░██   ░██   ░██░██
 ░███████ ░██   ░██   ░██ ░███████
       ░██░██   ░██   ░██       ░██
 ░███████ ░██   ░██   ░██ ░███████

                                                  ░██

 ░███████ ░█████████████  ░███████ ░█████████████ ░██ ░███████ ░██░████
░██       ░██   ░██   ░██░██       ░██   ░██   ░██░██░██       ░███
 ░███████ ░██   ░██   ░██ ░███████ ░██   ░██   ░██░██ ░███████ ░██
       ░██░██   ░██   ░██       ░██░██   ░██   ░██░██       ░██░██
 ░███████ ░██   ░██   ░██ ░███████ ░██   ░██   ░██░██ ░███████ ░██
```
<!-- banner:end -->
<!-- prettier-ignore-end -->

🟩 leyyo
🟩 sms
🟩 smsmisr
🟩 egypt
🟩 middle-east
🟩 http
🟩 experimental

🟦 typescript

🟥 x-be-component
🟥 x-mr-child

Stability: experimental, no stability promise yet.

# @leyyo/sms-smsmisr

The [SMS Misr](https://smsmisr.com) driver of the Leyyo SMS senders: the API v2 (`POST /messages`)
of the Egyptian provider through `HttpClient` of `@leyyo/http`, without an SDK. It extends `SmsBase`
of `@leyyo/sms`, so it has the same `send`, setup, health check, metrics and errors as every SMS
driver. The application attaches an http-client provider (`@leyyo/http-fetch`,
`@leyyo/http-axios`).

```ts
import { FetchProvider } from '@leyyo/http-fetch';
import { SMS_SMSMISR_CONFIG, SmsSmsmisr } from '@leyyo/sms-smsmisr';

FetchProvider.create().client({ timeoutMs: 30_000 }).attach();
SmsSmsmisr.configure(SMS_SMSMISR_CONFIG); // `main`, SMS_SMSMISR_*
```

| Option          | `SMS_SMSMISR_*`   | Default                          | What it is                                                                                                   |
| --------------- | ----------------- | -------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| `clientId`      | `CLIENT_ID`       | required                         | the account ID, sent as the header `X-Client-Id`                                                             |
| `apiKey`        | `API_KEY`         | required                         | an API key with the permission "Send SMS", and "SMS OTP" for templates, sent as Bearer                       |
| `from`          | `FROM`            | none                             | the approved sender of the messages that give none, in its exact case                                        |
| `baseUrl`       | `BASE_URL`        | `https://api.smsmisr.com/api/v2` | the address of the API with its path: the simulator, a reseller's own domain, a proxy, a test                |
| `insecure`      | `INSECURE_REASON` | none                             | `{ reason }`: the exception from the transport policy of `@leyyo/core` for an `http://` baseUrl off loopback |
| `callTimeoutMs` | `CALL_TIMEOUT_MS` | 1 minute                         | one send; also the client's limit; `0` for none                                                              |
| `eager`         | `EAGER`           | off                              | open the connection at start, not on its first send; `SMS_EAGER` wins over it                                |

An `http://` `baseUrl` off loopback is refused when the connection is attached, or at start for a
config (`leyyo.core.transport.refused`), not on its first call; `insecure: { reason }`
(`SMS_SMSMISR_INSECURE_REASON`) or the trusted network of the deployment
(`TRANSPORT_TRUSTED_HOSTS`) lets it through; loopback needs neither.

`clientId`, `apiKey` and `baseUrl` are sealed, `apiKey` secret. A missing or empty account ID or key
stops the connect (`leyyo.sms.smsmisr.missing-credentials`). The client sends no correlation id and
no baggage. `connectTimeoutMs` is not used: opening makes no call.

The user name and the password of SMS Misr's older API do not work here; make a key under
"Integrations" of the account.

> Written from the provider's documentation and not tried on a real account yet: send one real
> message before you rely on it.

## How it sends

- **Connect** makes no call. **`ping`** reads the senders of the account (`GET /senders`), which
  every key that may send can read; it proves the credentials and sends nothing.
- **One recipient per call**, at most 4 at a time (`deliverEach`); the API takes one number. The
  campaigns of the API, for up to 500 000 numbers, are not used: they need a preview, polling and a
  confirmation of its price.
- **Text**: `sender`, `destination` (E.164 with `+`) and `body` as JSON to `POST /messages`. The port
  fields are not sent.
- **Template**: `sender`, `to`, `templateCode` and `code` to `POST /otp`. A template of SMS Misr
  holds one one-time code: `template: { id: 'sys-ar', data: { code: '482193' } }`. `id` is one of the
  system's (`sys-` and a language) or an approved one of the account (`tpl-` and 32 hex digits).
- **`Idempotency-Key`**: required; a new UUID per call. SMS Misr advises to repeat an unanswered
  call with the same key; the driver never sends a message twice, so its recipient is `unknown`.
- **Sender**: required, active on the account, 1 to 11 ASCII letters, digits, `- = > ^ . & % *` and
  single spaces between words, in its exact case.
- **Refused before the call** (`SmsInvalidError` with the `field`):

  | What                                                                                                          | `field`    |
  | ------------------------------------------------------------------------------------------------------------- | ---------- |
  | no sender, a phone number as the sender, two spaces in a row in it                                            | `from`     |
  | a `template` with another form of `id`, without a `code` of 1 to 8 ASCII letters or digits, or with more data | `template` |
  | a text of more than 5 parts (`SMS_SMSMISR_MAX_SEGMENTS`)                                                      | `text`     |
  | a `sendAt`: only a campaign can wait                                                                          | `send-at`  |
  | a `validityMs`: the API has no validity                                                                       | `validity` |

- **Dropped**: `reference` and tags; the API has no field for them.
- **Answer**: `data.id` is the `messageId`, `data.parts` the `segments`. `ok` other than `true`, no
  id or the status `Rejected` is a failure. Without a code or a status it fails with
  `SmsProviderError` (`not-answered`) and leaves the recipient `unknown`: its message may have gone,
  so do not send it again blindly.
- **Parts**: SMS Misr picks the encoding from the text and sends a line break as CRLF, two
  characters; the driver counts it so. The data sheet gives 153 and 67 characters per part of a long
  text, the simulator 152 and 66. The driver takes the first, so a text of 761 to 765 characters (331
  to 335 in Unicode) may still be refused by the API (`sms_part_limit`).
- No retries (`docs/design.md`).

## Delivery reports

None. The guide of SMS Misr says that it has no delivery webhook for SMS, so `report` is refused
(`leyyo.sms.report.unsupported`). What became of a message can be read with
`GET /messages/{messageId}`, which this driver does not call.

## The simulator

SMS Misr has a public simulator that takes the same calls, sends nothing and needs no account:
`baseUrl: SMS_SMSMISR_SANDBOX_BASE_URL`, the account ID `sandbox` and a token of the form
`sbx_<uuid>`. It takes the senders `SMS Sender` (texts) and `OTP Sender` (templates) and only the
number +1 202 555 0123, and has no `GET /senders`, so `ping` and the
health check fail there.

## Errors

The code of the answer (`error`) first, also in a `200`, then the status (`classOfStatus` of the
base, 409 as `SmsProviderError`). The `reason` is the code:

| SMS Misr code                                                                                                                                                                                                                                 | Error                    |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------ |
| `invalid_credentials`, `forbidden` (the key lacks the permission), `sms_forbidden` (not a sender of the account); another 401, 403                                                                                                            | `SmsAuthenticationError` |
| `sms_invalid_destination`                                                                                                                                                                                                                     | `SmsInvalidNumberError`  |
| `invalid_input`, `sms_invalid_body`, `request_too_large`, `sms_part_limit`, `sms_route_unavailable` (the sender has no route to the network), `otp_invalid_code`, `otp_template_unavailable`; the status `Rejected` (`rejected`); another 4xx | `SmsRejectedError`       |
| `wallet_credit_unavailable`, `rate_limited`, `otp_rate_limited`; another 429                                                                                                                                                                  | `SmsQuotaError`          |
| `temporarily_unavailable`; another 502, 503; not reached                                                                                                                                                                                      | `SmsUnavailableError`    |
| 408, 504; the client's or the call's time limit                                                                                                                                                                                               | `SmsTimeoutError`        |
| `unexpected`, `sms_key_conflict`, another code in a `200` or a 409; another 5xx; an answer without an id                                                                                                                                      | `SmsProviderError`       |

An authentication or a quota error stops the send: the recipients not tried yet are `unsent`.

Relied on: the [messaging guide](https://beta.smsmisr.com/developers/messaging?lang=en) of the API
v2 with its OpenAPI file and data sheet, the
[SMS API page](https://beta.smsmisr.com/service?topic=sms-api&lang=en) and the
[simulator](https://beta.smsmisr.com/sandbox?lang=en), read 2026-12-28. The guide has no full list
of error codes; most of the codes above are those the simulator answers.

## Tests

`smsSuite` and the driver's own checks run against a fake of the HTTP API on a local HTTP server
(`vitestKit.useHttpServer` of `@leyyo/test`) through `@leyyo/http-fetch`; no test reaches the
network. The Egyptian numbers of the tests (`+20 100 000 000x`) are made up.

`test/live.test.ts` sends one real SMS when these are set, and is skipped otherwise; it prints no
value:

```sh
SMS_SMSMISR_CLIENT_ID=<the account ID> \
SMS_SMSMISR_API_KEY=<the API key> \
SMS_SMSMISR_FROM=<an approved sender> \
SMS_SMSMISR_TEST_TO=<the recipient, E.164> \
npx vitest run test/live.test.ts
```
