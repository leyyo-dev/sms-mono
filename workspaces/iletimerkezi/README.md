<!-- prettier-ignore-start -->
<!-- banner:start -->
```text
 ░███████ ░█████████████  ░███████
░██       ░██   ░██   ░██░██
 ░███████ ░██   ░██   ░██ ░███████
       ░██░██   ░██   ░██       ░██
 ░███████ ░██   ░██   ░██ ░███████

░██░██            ░██   ░██                                 ░██                         ░██
   ░██            ░██                                       ░██
░██░██ ░███████░████████░██░█████████████  ░███████ ░██░████░██    ░██░███████░█████████░██
░██░██░██    ░██  ░██   ░██░██   ░██   ░██░██    ░██░███    ░██   ░██░██    ░██    ░███ ░██
░██░██░█████████  ░██   ░██░██   ░██   ░██░█████████░██     ░███████ ░█████████  ░███   ░██
░██░██░██         ░██   ░██░██   ░██   ░██░██       ░██     ░██   ░██░██       ░███     ░██
░██░██ ░███████    ░████░██░██   ░██   ░██ ░███████ ░██     ░██    ░██░███████░█████████░██
```
<!-- banner:end -->
<!-- prettier-ignore-end -->

🟩 leyyo
🟩 sms
🟩 iletimerkezi
🟩 turkey
🟩 http
🟩 experimental

🟦 typescript

🟥 x-be-component
🟥 x-mr-child

Stability: experimental, no stability promise yet.

# @leyyo/sms-iletimerkezi

The [iletiMerkezi](https://www.iletimerkezi.com) driver of the Leyyo SMS senders: `POST
/v1/send-sms/json` of its REST API through `HttpClient` of `@leyyo/http`, the API key and hash of
its panel in the body. It extends `SmsBase` of `@leyyo/sms`, so it has the same `send`, setup,
health check, metrics and errors as every SMS driver. The application attaches an http-client
provider (`@leyyo/http-fetch`, `@leyyo/http-axios`).

```ts
import { FetchProvider } from '@leyyo/http-fetch';
import { SMS_ILETIMERKEZI_CONFIG, SmsIletimerkezi } from '@leyyo/sms-iletimerkezi';

FetchProvider.create().client({ timeoutMs: 30_000 }).attach();
SmsIletimerkezi.configure(SMS_ILETIMERKEZI_CONFIG); // `main`, SMS_ILETIMERKEZI_*
```

| Option          | `SMS_ILETIMERKEZI_*` | Default                        | What it is                                                                                                   |
| --------------- | -------------------- | ------------------------------ | ------------------------------------------------------------------------------------------------------------ |
| `apiKey`        | `API_KEY`            | required                       | the API key (Settings > Security > API Access of the panel)                                                  |
| `apiHash`       | `API_HASH`           | required                       | the API hash the panel gives with it                                                                         |
| `isCommercial`  | `IS_COMMERCIAL`      | `false`                        | `iys`: commercial messages, checked against the İYS consents                                                 |
| `iysList`       | `IYS_LIST`           | none                           | `iysList`: `BIREYSEL` or `TACIR`; required with `isCommercial`                                               |
| `baseUrl`       | `BASE_URL`           | `https://api.iletimerkezi.com` | the address of the API (a proxy, a test)                                                                     |
| `insecure`      | `INSECURE_REASON`    | none                           | `{ reason }`: the exception from the transport policy of `@leyyo/core` for an `http://` baseUrl off loopback |
| `from`          | `FROM`               | none                           | the sender of the messages that give none                                                                    |
| `callTimeoutMs` | `CALL_TIMEOUT_MS`    | 1 minute                       | one send or ping; also the client's limit; `0` for none                                                      |
| `eager`         | `EAGER`              | off                            | open the connection at start, not on its first send; `SMS_EAGER` wins over it                                |

Since 2026-12-02 (common-1660) an `http://` `baseUrl` off loopback is refused when the connection is attached, or at start for a config (`leyyo.core.transport.refused`), not on its first call; `insecure: { reason }` (`SMS_ILETIMERKEZI_INSECURE_REASON`) or the trusted network of the deployment (`TRANSPORT_TRUSTED_HOSTS`) lets it through; loopback needs neither.

`apiKey`, `apiHash` and `baseUrl` are sealed. An empty key or hash stops the connect
(`leyyo.sms.iletimerkezi.missing-credentials`), as does `isCommercial` without `iysList`
(`leyyo.sms.iletimerkezi.missing-iys-list`). The hash is the panel's value, used as it is; it is
not computed. The client sends no correlation id, no baggage and no `Authorization` header.
`connectTimeoutMs` is not used: opening makes no call.

## How it sends

- **Connect** makes no call. `ping` reads the balance (`POST /v1/get-balance/json`), which
  proves the key, the hash and the API access of the panel and costs nothing.
- **One order per message**: every recipient in `order.message.receipents.number` (the API's own
  spelling), at most 50,000 (`SMS_ILETIMERKEZI_MAX_RECIPIENTS`).
- **Order**: `sender`, `iys` (`"1"` with `isCommercial`, else `"0"`), `iysList`, `sendDateTime`
  (`sendAt` as `dd/MM/yyyy HH:mm` on the wall clock of Istanbul, rounded up to the minute) and
  `message.text`. iletiMerkezi drops the commercial recipients without İYS consent itself. The
  `APITEST` sender sends a fixed test text, for trying the API before a sender is approved.
- **Numbers**: a Turkish number as `90` and ten digits; another one in E.164 with `+` (the
  account needs the abroad mode of the panel, else iletiMerkezi answers 466).
- **Character set**: none in the request; the panel's language setting decides (GSM-7 by default,
  which turns Turkish letters into Latin ones; Turkish or Unicode once enabled in the panel).
- **Refused before the call** (`SmsInvalidError` with the `field`):

  | What                                                                                                                    | `field`    |
  | ----------------------------------------------------------------------------------------------------------------------- | ---------- |
  | no sender, a phone number or a short code (only approved sender ids)                                                    | `from`     |
  | a sender id that breaks BTK's rule: fewer than 3 characters, two spaces in a row, digits with `O` or `I` in their place | `from`     |
  | a `template`: iletiMerkezi has none                                                                                     | `template` |
  | a `validityMs`: `send-sms` has no validity                                                                              | `validity` |
  | more than 50,000 recipients                                                                                             | `to`       |

- **Dropped**: `reference` and `tags` (the API keeps neither).
- **Answer**: `response.order.id` is the message's `messageId`; the answer has no result per
  recipient, so every recipient is accepted. A 200 whose `response.status.code` is not 200 fails
  with the class of that code.
- **Parts**: the answer has no count, so `segments` is the base's count. The base counts a text
  with Turkish letters as UCS-2 (70 characters a part), while iletiMerkezi's Turkish mode uses the
  Turkish shift table of GSM-7 (150 characters a part), and every message carries the `B186`
  operator code iletiMerkezi adds (155 GSM-7 characters a part): the billed parts may differ.
- **Sender ids**: letters, digits and spaces only (no `senderChars`): İleti Merkezi refuses Turkish
  letters (error 460) and its guide says only that some carriers take a dot, which is no rule of
  the API.
- **BTK's rule for sender ids** (2026-12-19, sms-22): since 2026-04-01 the alphanumeric sender
  id of an application's message in Turkey has 3 to 11 characters, does not start or end with a
  space, has no two spaces in a row, and has no letters standing in for the digits of a number
  (`O` for `0`, `I` for `1`). A `from` that breaks it is refused before the call
  (`SmsInvalidError`, `field` `from`); the `from` of the options stops the connect
  (`leyyo.sms.iletimerkezi.wrong-sender-id`). The decision judges the intent of such letters, which code
  cannot: the driver refuses only an id made of digits, `O` and `I` alone (`O85O3O5I`), never a
  name with those letters (`OTO KIOSK 1`). An id of digits only never reaches the driver: the
  base reads it as a short code or a phone number.
- No retries (`docs/design.md`).

## Delivery reports

`report` reads the webhook of the panel (Ayarlar → API → Webhook; `{ "report": { ... } }`, JSON),
checked by the secret of its address: set the webhook address with `?secret=<reportSecret>`
(`SMS_ILETIMERKEZI_REPORT_SECRET`), since İleti Merkezi signs no report. The `messageId` is
`packet_id` (the order id of a send); `accepted` is `sent`, `delivered` `delivered`,
`undelivered` `failed`.

## Errors

`response.status.code` first (in an error status or in a 200), then the HTTP status
(`classOfStatus` of the base):

| iletiMerkezi code                                                                                                                    | Error                    |
| ------------------------------------------------------------------------------------------------------------------------------------ | ------------------------ |
| 401 (key, hash, API access or IP), 450 (sender not usable), 459, 460 (sender), 467 (documents missing), 468, 469, 470 (İYS settings) | `SmsAuthenticationError` |
| 452 (wrong recipients), 466 (wrong number)                                                                                           | `SmsInvalidNumberError`  |
| 400, 404, 422, 451 (repeated order), 453 (order too big), 454 (empty text), 457, 458 (dates); another 4xx                            | `SmsRejectedError`       |
| 402 (balance); 429                                                                                                                   | `SmsQuotaError`          |
| 503, 502; not reached                                                                                                                | `SmsUnavailableError`    |
| 408, 504; the client's or the call's time limit                                                                                      | `SmsTimeoutError`        |
| an unknown code in a 200; another 5xx; an answer without an order id                                                                 | `SmsProviderError`       |

Relied on: [send-sms](https://www.iletimerkezi.com/docs/api/send-sms) (the body, `iys` and
`iysList`, `sendDateTime` as `dd/MM/yyyy HH:mm` in Turkish time, the number forms, 50,000
recipients, `response.order.id`), [error codes](https://www.iletimerkezi.com/docs/api/error-codes),
[authentication](https://www.iletimerkezi.com/docs/api/authentication) (the key and hash of the
panel, not computed), [overview](https://www.iletimerkezi.com/docs/api/overview) (sender ids,
character modes and the abroad mode) and [test mode](https://www.iletimerkezi.com/docs/api/test-mode)
(`APITEST`, `get-balance`), read 2026-11-21.

## Documents

Read on 2026-12-19, besides the documents each section above names:

- BTK's board decision [2025/DK-YED/398](https://www.btk.gov.tr/s3/web-btk-site/7708c26c-5161-4919-8b3d-daa31d4ac8fb/2026/03/55cc1c4f-a85c-4505-8d76-43c2b3098046.pdf)
  of 2025-12-16, "Arayan Hat Bilgisi (CLI) Kullanımına İlişkin Usul ve Esaslarda Değişiklik"
  (found through the search of <https://www.btk.gov.tr/kurul-kararlari>), read 2026-12-19: it
  adds paragraph 3 to article 7 of the CLI rules, for the alphanumeric sender id of the messages
  of applications (A2P): (a) at least 3 and at most 11 characters; (b) not digits only, the
  allocated short numbers of the national numbering plan aside, and no alphanumeric characters
  used to imitate a number (its examples: `O` for `0`, `I` for `1`); (c) no space at its start or
  end, no two or more spaces in a row. In force since 2026-04-01 (its article 4).

## Tests

`smsSuite` and the driver's own checks run against a fake of the REST API on a local HTTP server
(`vitestKit.useHttpServer` of `@leyyo/test`) through `@leyyo/http-fetch`; no test reaches the
network.

`test/live.test.ts` reads the balance and sends one real SMS when these are set, and is skipped
otherwise; it prints no value:

```sh
SMS_ILETIMERKEZI_API_KEY=<the API key> \
SMS_ILETIMERKEZI_API_HASH=<the API hash> \
SMS_ILETIMERKEZI_FROM=<an approved sender id, or APITEST> \
SMS_ILETIMERKEZI_TEST_TO=<the recipient, E.164> \
npx vitest run test/live.test.ts
```
