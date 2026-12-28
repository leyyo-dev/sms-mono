<!-- prettier-ignore-start -->
<!-- banner:start -->
```text
 ░███████ ░█████████████  ░███████
░██       ░██   ░██   ░██░██
 ░███████ ░██   ░██   ░██ ░███████
       ░██░██   ░██   ░██       ░██
 ░███████ ░██   ░██   ░██ ░███████

                                                                     ░██

 ░███████ ░█████████████  ░███████ ░█████████████  ░██████  ░███████ ░██░██    ░██ ░███████  ░███████
░██       ░██   ░██   ░██░██       ░██   ░██   ░██      ░██░██       ░██░██    ░██░██    ░██░██
 ░███████ ░██   ░██   ░██ ░███████ ░██   ░██   ░██ ░███████ ░███████ ░██ ░██  ░██ ░██    ░██ ░███████
       ░██░██   ░██   ░██       ░██░██   ░██   ░██░██   ░██       ░██░██  ░██░██  ░██    ░██       ░██
 ░███████ ░██   ░██   ░██ ░███████ ░██   ░██   ░██ ░█████░██░███████ ░██   ░███    ░███████  ░███████
```
<!-- banner:end -->
<!-- prettier-ignore-end -->

🟩 leyyo
🟩 sms
🟩 smsmasivos
🟩 mexico
🟩 north-america
🟩 http
🟩 experimental

🟦 typescript

🟥 x-be-component
🟥 x-mr-child

Stability: experimental, no stability promise yet.

# @leyyo/sms-smsmasivos

The [SMS Masivos](https://www.smsmasivos.com.mx) driver of the Leyyo SMS senders: the SMS API
(`POST /sms/send`, JSON) of the Mexican provider through `HttpClient` of `@leyyo/http`, without an
SDK, the API key of the account in the header `apikey`. It extends `SmsBase` of `@leyyo/sms`, so it
has the same `send`, setup, health check, metrics and errors as every SMS driver. The application
attaches an http-client provider (`@leyyo/http-fetch`, `@leyyo/http-axios`).

```ts
import { FetchProvider } from '@leyyo/http-fetch';
import { SMS_SMSMASIVOS_CONFIG, SmsSmsmasivos } from '@leyyo/sms-smsmasivos';

FetchProvider.create().client({ timeoutMs: 30_000 }).attach();
SmsSmsmasivos.configure(SMS_SMSMASIVOS_CONFIG); // `main`, SMS_SMSMASIVOS_*
```

A connection that delivers and charges nothing, for a test environment:

```ts
SmsSmsmasivos.named('trial').configure({
  apiKey: process.env.SMSMASIVOS_API_KEY ?? '',
  sandbox: true, // up to 100 messages a day
});
```

SMS Masivos reaches only Mexican numbers. For other countries attach a second connection with
another driver.

| Option          | `SMS_SMSMASIVOS_*` | Default                         | What it is                                                                                                   |
| --------------- | ------------------ | ------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| `apiKey`        | `API_KEY`          | required                        | the API key of the account, sent as the header `apikey`                                                      |
| `from`          | `FROM`             | the default sender              | a contracted sender name of the messages that give none: up to 11 letters and digits                         |
| `sandbox`       | `SANDBOX`          | off                             | `sandbox: 1` on every message: checked and answered, never delivered or charged, up to 100 a day             |
| `maxTextLength` | `MAX_TEXT_LENGTH`  | `160`                           | the longest text, in characters of the GSM alphabet; raise it only for an account that takes longer texts    |
| `baseUrl`       | `BASE_URL`         | `https://api.smsmasivos.com.mx` | the address of the API: a proxy, a test                                                                      |
| `reportSecret`  | `REPORT_SECRET`    | none                            | the secret of the address of the delivery reports (`?secret=`), checked by `report`                          |
| `insecure`      | `INSECURE_REASON`  | none                            | `{ reason }`: the exception from the transport policy of `@leyyo/core` for an `http://` baseUrl off loopback |
| `callTimeoutMs` | `CALL_TIMEOUT_MS`  | 1 minute                        | one send; also the client's limit; `0` for none                                                              |
| `eager`         | `EAGER`            | off                             | open the connection at start, not on its first send; `SMS_EAGER` wins over it                                |

An `http://` `baseUrl` off loopback is refused when the connection is attached, or at start for a
config (`leyyo.core.transport.refused`), not on its first call; `insecure: { reason }`
(`SMS_SMSMASIVOS_INSECURE_REASON`) or the trusted network of the deployment
(`TRANSPORT_TRUSTED_HOSTS`) lets it through; loopback needs neither.

`apiKey` and `baseUrl` are sealed, `apiKey` and `reportSecret` secret. A missing or empty key stops
the connect (`leyyo.sms.smsmasivos.missing-credentials`). The key goes only in its header, never in
an address. The client sends no correlation id, no baggage and no `Authorization`.
`connectTimeoutMs` is not used: opening makes no call.

> Written from the provider's documentation and not tried on a real account yet: send one real
> message before you rely on it.

## How it sends

- **Connect** makes no call. **`ping`** reads the credit of the account (`POST /credits/consult`),
  which proves the key and sends nothing.
- **One call per message**, to at most 500 recipients (`SMS_SMSMASIVOS_MAX_RECIPIENTS`); more are
  refused, not split.
- **JSON body**: `message`, `numbers` (ten digits each, joined with commas), `country_code` (`52`),
  `sender`, `date` (`sendAt`) and `sandbox`. `shorten_url`, `flash` and `extra_params` are not sent.
- **Text**: 160 characters, and no parts. SMS Masivos replaces accents (`á` goes out as `a`), so the
  driver counts the text without them and sends it as it was given. The documentation is not of one mind about
  longer texts (see below); `maxTextLength` raises the limit for an account that takes them.
- **Sender**: only a name contracted with SMS Masivos. With any other name the message still goes,
  under the default sender, and the answer does not say so.
- **`sendAt`** goes as `yyyy-MM-dd HH:mm:ss` on the clock of Mexico City, rounded up to the second.
- **One-time codes**: SMS Masivos asks to send them through its verification service
  (`/v2/otp`), which makes and checks the code itself; this driver does not call it.
- **Refused before the call** (`SmsInvalidError` with the `field`):

  | What                                                                                                                                                  | `field`    |
  | ----------------------------------------------------------------------------------------------------------------------------------------------------- | ---------- |
  | a recipient that is not `+52` and ten digits (also the old `+521` form); one refuses the whole message                                                | `to`       |
  | more than 500 recipients                                                                                                                              | `to`       |
  | a text above the limit, or with a character that is neither in the GSM alphabet nor an accented Latin letter (an emoji, Cyrillic, typographic quotes) | `text`     |
  | a phone number or a short code as the sender                                                                                                          | `from`     |
  | a `template`: the API takes a text                                                                                                                    | `template` |
  | a `validityMs`: the API has no validity                                                                                                               | `validity` |

- **Dropped**: `reference` and `tags`.
- **Answer**: `"success": true` with `references`; the `reference` of a number is the `messageId` of
  its recipient, matched by the number, not by its place. A recipient without one is not accepted,
  with the reason `not-answered`; when no recipient has one the send fails with `SmsProviderError`.
  In both cases the message may have gone: do not send it again blindly. A `200` without
  `"success": true` is an error.
- No retries (`docs/design.md`).

## Delivery reports

`report` reads the delivery statuses SMS Masivos sends to the webhook set in its panel (or with
`POST /webhook/add`), checked by the secret of that address: give SMS Masivos the address with
`?secret=<reportSecret>` (`SMS_SMSMASIVOS_REPORT_SECRET`), since it signs no call. The fields come
in the query of a `GET` or in the body of a `POST`, url-encoded or multipart; all are read.

**The application needs more than the `POST` route.** SMS Masivos sends a `HEAD` request to the
address before every event, and a `GET` when the webhook is added through the API: add routes for
both that answer `200`. Without a `200` an event is sent again, up to 25 times, so the same report
may come more than once and out of order.

`reference` is the `messageId`, `number` the `to`. `date` names no time zone, so `at` is left out. A
reply of a recipient (`type=response`) gives no report.

| `status`                                                                                        | Report      |
| ----------------------------------------------------------------------------------------------- | ----------- |
| `0` delivered                                                                                   | `delivered` |
| `1` not delivered, `8` error                                                                    | `failed`    |
| `3` expired                                                                                     | `expired`   |
| `4` rejected, `6` unknown number, `7` wrong form, `9` phishing, `10` blacklist, `11` fixed line | `rejected`  |
| `2` disconnected for a while, `5` unknown, `13` blocked for a while; any other                  | `unknown`   |

The number of the status is the `reason` of the ones not delivered.

## Errors

The `code` of the answer first (also in a `200`), then the status (`classOfStatus` of the base, `402`
as credit); the code is the `reason`:

| SMS Masivos                                                                                               | Error                    |
| --------------------------------------------------------------------------------------------------------- | ------------------------ |
| `auth_01`, `auth_05` (the API key); 401, 403                                                              | `SmsAuthenticationError` |
| `sms_06`, `sms_07` (credit), `rate_01`, `rate_limit_daily` (too many calls); 402, 429                     | `SmsQuotaError`          |
| `sms_03`, `sms_04` (a number is missing or does not have ten digits)                                      | `SmsInvalidNumberError`  |
| `sms_02` (the text is too long), `sms_15` (more than 500 numbers), `sms_16` (a number twice); another 4xx | `SmsRejectedError`       |
| 502, 503; not reached                                                                                     | `SmsUnavailableError`    |
| 408, 504; the client's or the call's time limit                                                           | `SmsTimeoutError`        |
| another 5xx; another code, or none, in a `200`                                                            | `SmsProviderError`       |

Relied on, read 2026-12-28: the provider's [SMS API page](https://www.smsmasivos.com.mx/api-sms), its
guides ([PHP](https://www.smsmasivos.com.mx/blog/como-enviar-sms-con-php-tutorial-completo-para-enviar-mensajes-de-texto-a-traves-de-api),
[sending by API](https://www.smsmasivos.com.mx/blog/como-enviar-sms-por-api-en-mexico),
[webhooks](https://www.smsmasivos.com.mx/blog/webhooks-sms-guia-integracion-tiempo-real)) and the
source of its own [MCP server](https://github.com/SMS-Masivos/mcp-server). The API reference
(`app.smsmasivos.com.mx/api-docs`) refuses automated readers, so it was **not** read: the list of
codes above is the one of the open pages and may miss some; an unknown code is never a success. Left
open by the sources, and how the driver reads it:

- The longest text: the guides say 160 characters and `sms_02` above, another page that a longer text
  is cut, the MCP server allows 1600. The driver keeps 160 unless `maxTextLength` says more.
- Which letters are replaced: only accents are named. The driver takes every accented Latin letter
  and refuses other characters; try a text with rare ones on your own number first.
- The time zone of `date` is "hora de México": read as Mexico City's.
- `sms_06` and `sms_07` are both given for a missing credit, `auth_01` and `auth_05` for a wrong key;
  both are mapped.

## Tests

`smsSuite` and the driver's own checks run against a fake of the HTTP API on a local HTTP server
(`vitestKit.useHttpServer` of `@leyyo/test`) through `@leyyo/http-fetch`; no test reaches the
network. The Mexican numbers of the tests (`+52 55 0000 00xx`) are made up.

`test/live.test.ts` sends one real SMS when these are set, and is skipped otherwise; it prints no
value:

```sh
SMS_SMSMASIVOS_API_KEY=<the API key of the account> \
SMS_SMSMASIVOS_TEST_TO=<the recipient, a Mexican number in E.164> \
npx vitest run test/live.test.ts
```

`SMS_SMSMASIVOS_FROM` sets a contracted sender, `SMS_SMSMASIVOS_SANDBOX=true` delivers nothing.
