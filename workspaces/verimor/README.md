<!-- prettier-ignore-start -->
<!-- banner:start -->
```text
 ░███████ ░█████████████  ░███████
░██       ░██   ░██   ░██░██
 ░███████ ░██   ░██   ░██ ░███████
       ░██░██   ░██   ░██       ░██
 ░███████ ░██   ░██   ░██ ░███████

                            ░██

░██    ░██ ░███████ ░██░████░██░█████████████  ░███████ ░██░████
░██    ░██░██    ░██░███    ░██░██   ░██   ░██░██    ░██░███
 ░██  ░██ ░█████████░██     ░██░██   ░██   ░██░██    ░██░██
  ░██░██  ░██       ░██     ░██░██   ░██   ░██░██    ░██░██
   ░███    ░███████ ░██     ░██░██   ░██   ░██ ░███████ ░██
```
<!-- banner:end -->
<!-- prettier-ignore-end -->

🟩 leyyo
🟩 sms
🟩 verimor
🟩 turkey
🟩 http
🟩 experimental

🟦 typescript

🟥 x-be-component
🟥 x-mr-child

Stability: experimental, no stability promise yet.

# @leyyo/sms-verimor

The [Verimor](https://www.verimor.com.tr) driver of the Leyyo SMS senders: `POST /v2/send.json`
of its SMS API through `HttpClient` of `@leyyo/http`, the user name and API password in the JSON
body. It extends `SmsBase` of `@leyyo/sms`, so it has the same `send`, setup, health check,
metrics and errors as every SMS driver. The application attaches an http-client provider
(`@leyyo/http-fetch`, `@leyyo/http-axios`).

```ts
import { FetchProvider } from '@leyyo/http-fetch';
import { SMS_VERIMOR_CONFIG, SmsVerimor } from '@leyyo/sms-verimor';

FetchProvider.create().client({ timeoutMs: 30_000 }).attach();
SmsVerimor.configure(SMS_VERIMOR_CONFIG); // `main`, SMS_VERIMOR_*
```

| Option             | `SMS_VERIMOR_*`      | Default                      | What it is                                                                                                   |
| ------------------ | -------------------- | ---------------------------- | ------------------------------------------------------------------------------------------------------------ |
| `username`         | `USERNAME`           | required                     | the account's user name, its 12-digit number                                                                 |
| `password`         | `PASSWORD`           | required                     | the API password set in the account's online management (OİM)                                                |
| `datacoding`       | `DATACODING`         | from the text                | `0` GSM-7, `1` Turkish, `2` Unicode, for every text                                                          |
| `isCommercial`     | `IS_COMMERCIAL`      | `false`                      | `is_commercial`: commercial messages, checked against İYS                                                    |
| `iysRecipientType` | `IYS_RECIPIENT_TYPE` | none                         | `BIREYSEL` or `TACIR`; required with `isCommercial`                                                          |
| `baseUrl`          | `BASE_URL`           | `https://sms.verimor.com.tr` | the address of the API (a proxy, a test)                                                                     |
| `insecure`         | `INSECURE_REASON`    | none                         | `{ reason }`: the exception from the transport policy of `@leyyo/core` for an `http://` baseUrl off loopback |
| `from`             | `FROM`               | the account's first header   | the sender of the messages that give none                                                                    |
| `callTimeoutMs`    | `CALL_TIMEOUT_MS`    | 1 minute                     | one send; also the client's limit; `0` for none                                                              |
| `eager`            | `EAGER`              | off                          | open the connection at start, not on its first send; `SMS_EAGER` wins over it                                |

Since 2026-12-02 (common-1660) an `http://` `baseUrl` off loopback is refused when the connection is attached, or at start for a config (`leyyo.core.transport.refused`), not on its first call; `insecure: { reason }` (`SMS_VERIMOR_INSECURE_REASON`) or the trusted network of the deployment (`TRANSPORT_TRUSTED_HOSTS`) lets it through; loopback needs neither.

`username`, `password` and `baseUrl` are sealed. An empty user name or password stops the connect
(`leyyo.sms.verimor.missing-credentials`), as does `isCommercial` without `iysRecipientType`
(`leyyo.sms.verimor.missing-iys-recipient-type`). Verimor sends only from the IP addresses allowed
in the account's SMS settings (else 401). The client sends no correlation id, no baggage and no
`Authorization` header. `connectTimeoutMs` is not used: opening makes no call.

## How it sends

- **Connect** makes no call, nor does `ping` (it only checks that the connection is open): the
  read calls of the API (`/v2/balance`, `/v2/headers`) take the password in the query string,
  where logs and proxies keep it.
- **One campaign per message**: one entry of `messages` with every recipient in `dest`, comma
  separated, at most 50,000 (`SMS_VERIMOR_MAX_RECIPIENTS`).
- **Body**: `username`, `password`, `source_addr` (the sender; without one Verimor uses the
  account's first header), `valid_for` (`validityMs` as `H:MM`, rounded up to the minute, at least
  `0:01`), `send_at` (`sendAt` in ISO 8601 on the wall clock of Istanbul with its offset),
  `custom_id` (`reference`), `datacoding`, `is_commercial` with `iys_recipient_type`, `messages`.
- **Numbers**: a Turkish number as `90` and ten digits; a number abroad as `00` and the number.
- **Character coding**: `datacoding` of the options, else from the text: `0` when it is GSM-7,
  `1` when only the Turkish letters `ŞşĞğçıİ` are outside GSM-7, else `2`. For a message with a
  recipient abroad it is left out, as Verimor asks; Verimor then chooses from the text.
- **Refused before the call** (`SmsInvalidError` with the `field`):

  | What                                                                                                                    | `field`    |
  | ----------------------------------------------------------------------------------------------------------------------- | ---------- |
  | a phone number or a short code as sender (`NUMERIC_SOURCE_ADDRESS_NOT_ALLOWED`)                                         | `from`     |
  | a sender id that breaks BTK's rule: fewer than 3 characters, two spaces in a row, digits with `O` or `I` in their place | `from`     |
  | a `template`: Verimor has none                                                                                          | `template` |
  | more than 50,000 recipients                                                                                             | `to`       |
  | a `validityMs` above 48 hours                                                                                           | `validity` |

- **Sender ids**: letters, digits, spaces and `*`, `-`, `.` (`senderChars`), the characters of
  Verimor's header rules (`INVALID_HEADER_NAME` of `POST /v2/header_requests`); Turkish letters
  are refused before the call. One older page of Verimor allows letters, digits and spaces only;
  the API's own error text is taken as the rule.
- **BTK's rule for sender ids** (2026-12-19, sms-22): since 2026-04-01 the alphanumeric sender
  id of an application's message in Turkey has 3 to 11 characters, does not start or end with a
  space, has no two spaces in a row, and has no letters standing in for the digits of a number
  (`O` for `0`, `I` for `1`). A `from` that breaks it is refused before the call
  (`SmsInvalidError`, `field` `from`); the `from` of the options stops the connect
  (`leyyo.sms.verimor.wrong-sender-id`). The decision judges the intent of such letters, which code
  cannot: the driver refuses only an id made of digits, `O` and `I` alone (`O85O3O5I`), never a
  name with those letters (`OTO KIOSK 1`). An id of digits only never reaches the driver: the
  base reads it as a short code or a phone number.
- **Dropped**: `tags` (the API keeps none).
- **Answer**: the plain-text campaign id is the message's `messageId`; the answer has no result
  per recipient, so every recipient is accepted. An answer that is no number fails with
  `SmsProviderError`.
- **Parts**: the answer has no count, so `segments` is the base's count, with the Turkish shift
  table (`shiftTable`), as `datacoding` `1` sends it: Turkish letters take two septets, 155 in one
  part and 149 in each of more. A number abroad is sent without the table, but still counted with
  it.
- No retries (`docs/design.md`).

## Delivery reports

`report` reads the push of delivery reports set in OİM (a JSON array), checked by the secret of its
address: set the push address with `?secret=<reportSecret>` (`SMS_VERIMOR_REPORT_SECRET`), since
Verimor signs no push. The `messageId` is `campaign_id` (the campaign id of a send); `SENDING` and
`WAITING` are `queued`, `SENT` `sent` (the operator gives no report), `NOT_DELIVERED` and
`SEND_ERROR` `failed`, the refusals (`REJECTED`, `NOT_ALLOWED_BY_IYS`, ...) `rejected`; `gsm_error`
is the reason. The times have no documented time zone and are left out. Verimor tries a push
again 3 times, 5 minutes apart, until it gets 200.

## Errors

The error text of the answer (its first word) first, then the status (`classOfStatus` of the
base):

| Verimor text                                                                                                                                                                                                                                                                                      | Error                    |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------ |
| `INVALID_SOURCE_ADDRESS`, `NUMERIC_SOURCE_ADDRESS_NOT_ALLOWED`, `MISSING_IYS_BRAND_CODE`, `AHS_AUTHORIZATION_ERROR`, `NO_AHS_BRAND_ERROR`, `COMMERCIAL_SENDING_ERROR_UNDER_150K`; 401 (wrong credentials, no allowed IP), 403                                                                     | `SmsAuthenticationError` |
| `INVALID_DESTINATION_ADDRESS`, `MISSING_DESTINATION_ADDRESS`                                                                                                                                                                                                                                      | `SmsInvalidNumberError`  |
| `FORBIDDEN_MESSAGE`, `MUKERRER_RAPORLAMA` (the same SMS within 24 hours), `MESSAGE_TOO_LONG`, `MISSING_MESSAGE`, `INVALID_PERIOD`, `INVALID_DELIVERY_TIME`, `INVALID_DATACODING`, `INVALID_IYS_RECIPIENT_TYPE`, `INVALID_UTF8`, `INVALID_JSON`, `MESSAGE_COUNT_LIMIT_EXCEEDED`; another 4xx (413) | `SmsRejectedError`       |
| `INSUFFICIENT_CREDITS`; 429                                                                                                                                                                                                                                                                       | `SmsQuotaError`          |
| 502, 503; not reached                                                                                                                                                                                                                                                                             | `SmsUnavailableError`    |
| 408, 504; the client's or the call's time limit                                                                                                                                                                                                                                                   | `SmsTimeoutError`        |
| another 5xx; an answer that is no campaign id                                                                                                                                                                                                                                                     | `SmsProviderError`       |

Relied on: [Verimor SMS API document](https://github.com/verimor/SMS-API/blob/master/user_guide.md)
(sending by POST JSON, every field of the body, `valid_for` from `00:01` to `48:00`, `send_at` in
ISO 8601, `datacoding` and its rule for numbers abroad, 50,000 messages a request, the plain-text
answers, the error texts, the part limits, the request limits), read 2026-11-21 (last changed
2026-03-18).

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

`smsSuite` and the driver's own checks run against a fake of the SMS API on a local HTTP server
(`vitestKit.useHttpServer` of `@leyyo/test`) through `@leyyo/http-fetch`; no test reaches the
network.

`test/live.test.ts` sends one real SMS when these are set, and is skipped otherwise; it prints no
value:

```sh
SMS_VERIMOR_USERNAME=<the account's number> \
SMS_VERIMOR_PASSWORD=<the API password> \
SMS_VERIMOR_TEST_TO=<the recipient, E.164> \
npx vitest run test/live.test.ts
```

`SMS_VERIMOR_FROM` sets the header; the machine's IP must be allowed in the account's SMS
settings.
