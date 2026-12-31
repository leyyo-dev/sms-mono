<!-- prettier-ignore-start -->
<!-- banner:start -->
```text
 ░███████ ░█████████████  ░███████
░██       ░██   ░██   ░██░██
 ░███████ ░██   ░██   ░██ ░███████
       ░██░██   ░██   ░██       ░██
 ░███████ ░██   ░██   ░██ ░███████

                         ░██       ░██░██       ░██
                         ░██          ░██       ░██
░█████████████  ░███████ ░████████ ░██░██ ░████████ ░███████ ░██    ░██
░██   ░██   ░██░██    ░██░██    ░██░██░██░██    ░██░██    ░██░██    ░██
░██   ░██   ░██░██    ░██░██    ░██░██░██░██    ░██░█████████ ░██  ░██
░██   ░██   ░██░██    ░██░███   ░██░██░██░██   ░███░██         ░██░██
░██   ░██   ░██ ░███████ ░██░█████ ░██░██ ░█████░██ ░███████    ░███
```
<!-- banner:end -->
<!-- prettier-ignore-end -->

🟩 leyyo
🟩 sms
🟩 mobildev
🟩 turkey
🟩 http
🟩 experimental

🟦 typescript

🟥 x-be-component
🟥 x-mr-child

Stability: experimental, no stability promise yet.

# @leyyo/sms-mobildev

The [Mobildev](https://www.mobildev.com) driver of the Leyyo SMS senders: `POST /` of its XML API
(`https://xmlapi.mobildev.com`) through `HttpClient` of `@leyyo/http`, the user name and password
as elements of the XML. It extends `SmsBase` of `@leyyo/sms`, so it has the same `send`, setup,
health check, metrics and errors as every SMS driver. The application attaches an http-client
provider (`@leyyo/http-fetch`, `@leyyo/http-axios`).

The driver builds the XML itself, every value escaped, without an XML library, and reads the
plain-text answer without a parser.

```ts
import { FetchProvider } from '@leyyo/http-fetch';
import { SMS_MOBILDEV_CONFIG, SmsMobildev } from '@leyyo/sms-mobildev';

FetchProvider.create().client({ timeoutMs: 30_000 }).attach();
SmsMobildev.configure(SMS_MOBILDEV_CONFIG); // `main`, SMS_MOBILDEV_*
```

| Option             | `SMS_MOBILDEV_*`     | Default                       | What it is                                                                                                   |
| ------------------ | -------------------- | ----------------------------- | ------------------------------------------------------------------------------------------------------------ |
| `username`         | `USERNAME`           | required                      | `UserName`: the user name of the account (its API key in the panel)                                          |
| `password`         | `PASSWORD`           | required                      | `PassWord`: its password (the API secret)                                                                    |
| `encoding`         | `ENCODING`           | from the text                 | `Encoding` of every text: `0` GSM-7, `1` Turkish letters or Unicode                                          |
| `isCommercial`     | `IS_COMMERCIAL`      | `false`                       | `MessageType` `C`: commercial messages, checked against İYS                                                  |
| `iysRecipientType` | `IYS_RECIPIENT_TYPE` | none                          | `BIREYSEL` (`B`) or `TACIR` (`T`); required with `isCommercial`                                              |
| `baseUrl`          | `BASE_URL`           | `https://xmlapi.mobildev.com` | the address of the API (the test API, a proxy, a test)                                                       |
| `insecure`         | `INSECURE_REASON`    | none                          | `{ reason }`: the exception from the transport policy of `@leyyo/core` for an `http://` baseUrl off loopback |
| `from`             | `FROM`               | none                          | `Originator`: the header of the messages that give none                                                      |
| `callTimeoutMs`    | `CALL_TIMEOUT_MS`    | 1 minute                      | one send or ping; also the client's limit; `0` for none                                                      |
| `eager`            | `EAGER`              | off                           | open the connection at start, not on its first send; `SMS_EAGER` wins over it                                |

Since 2026-12-02 (common-1660) an `http://` `baseUrl` off loopback is refused when the connection is attached, or at start for a config (`leyyo.core.transport.refused`), not on its first call; `insecure: { reason }` (`SMS_MOBILDEV_INSECURE_REASON`) or the trusted network of the deployment (`TRANSPORT_TRUSTED_HOSTS`) lets it through; loopback needs neither.

`username`, `password` and `baseUrl` are sealed. An empty user name or password stops the connect
(`leyyo.sms.mobildev.missing-credentials`), as does a control character in them
(`leyyo.sms.mobildev.wrong-option`): XML cannot carry it; so does `isCommercial` without
`iysRecipientType` (`leyyo.sms.mobildev.missing-iys-recipient-type`). Mobildev takes requests only
from the IP addresses registered for the account. Its test API, `SMS_MOBILDEV_TEST_URL`
(`https://test-xmlapi.mobildev.com`), simulates the sending. The client sends no correlation id, no
baggage and no `Authorization` header. `connectTimeoutMs` is not used: opening makes no call.

## How it sends

- **Connect** makes no call. `ping` reads the credits left (`<MainReportRoot>` with `Action` 4,
  answered with the credits on the first line and the account's originators on the next ones),
  which proves the credentials.
- **One request per recipient** (`deliverEach` of the base, four at a time): Mobildev documents
  `Numbers` as one number or a list, but not the separator of a list, and answers one id for one
  number, so every recipient gets its own request and its own id. `Content-Type:
application/xml; charset=utf-8`.
- **Elements of `MainmsgBody`**: `UserName`, `PassWord`, `Action` (`0`), `Mesgbody` (the text),
  `Numbers`, `AccountId` (empty), `Originator` (the sender; empty without one), `Blacklist` (`1`),
  `SDate` (`sendAt`) and `EDate` (`sendAt` or now, plus `validityMs`), both as `ddMMyyyyHHmm` on
  the wall clock of Istanbul, rounded up to the minute, empty without them; `Encoding`,
  `MessageType` (`N`, or `C` for commercial messages) and `RecipientType` (`B` or `T` for
  commercial messages, else empty).
- **Escaping**: `& < > " '` become `&amp; &lt; &gt; &quot; &apos;` in the text and in every element;
  a text with a control character (but tab, line feed and carriage return) is refused, as XML 1.0
  cannot carry it.
- **Numbers**: Turkish numbers only, as `90` and ten digits; the documents show no number abroad.
- **Character set**: `encoding` of the options, else from the text: `0` when it is GSM-7, else `1`
  (Turkish letters and every other character).
- **Refused before the call** (`SmsInvalidError` with the `field`):

  | What                                                                                                                    | `field`    |
  | ----------------------------------------------------------------------------------------------------------------------- | ---------- |
  | a phone number or a short code as sender (an originator is a name)                                                      | `from`     |
  | a sender id that breaks BTK's rule: fewer than 3 characters, two spaces in a row, digits with `O` or `I` in their place | `from`     |
  | a `template`: the XML API has none                                                                                      | `template` |
  | a number that is not Turkish                                                                                            | `to`       |
  | a control character in the text                                                                                         | `text`     |

- **Dropped**: `reference` and `tags` (the format of `Tags` is not documented).
- **Answer**: `ID: <id>` (with or without the space); the id is the recipient's `messageId`, and
  the first accepted one is the message's. Any other answer is an error code (below).
- **Parts**: the answer has no count, so `segments` is the base's count. The base counts a text
  with Turkish letters as UCS-2 (70 characters a part); Mobildev may bill it with the Turkish
  shift table (155 characters a part, the Turkish letters taking two).
- **Sender ids**: letters, digits, spaces and `.` (`senderChars`), so a header registered with a
  dot (`VELO A.S`) is sent as it is. Mobildev publishes no character list; the dot comes from a
  working integration (2026-11-21). Other signs and Turkish letters are refused before the call
  until a source says Mobildev takes them.
- **BTK's rule for sender ids** (2026-12-19, sms-22): since 2026-04-01 the alphanumeric sender
  id of an application's message in Turkey has 3 to 11 characters, does not start or end with a
  space, has no two spaces in a row, and has no letters standing in for the digits of a number
  (`O` for `0`, `I` for `1`). A `from` that breaks it is refused before the call
  (`SmsInvalidError`, `field` `from`); the `from` of the options stops the connect
  (`leyyo.sms.mobildev.wrong-sender-id`). The decision judges the intent of such letters, which code
  cannot: the driver refuses only an id made of digits, `O` and `I` alone (`O85O3O5I`), never a
  name with those letters (`OTO KIOSK 1`). An id of digits only never reaches the driver: the
  base reads it as a short code or a phone number.
- **Delivery reports** are not read (`canReport` is `false`). Mobildev pushes none, and its document
  shows only the query: a `MainReportRoot` with `MsgID`, with no layout of the answer and no list of
  the status codes (read again 2027-01-01). Asking for them waits until Mobildev documents both.
- No retries (`docs/design.md`).

## Errors

The two-digit code of the answer (in a 200 or in an error status) first, then the status
(`classOfStatus` of the base):

| Mobildev answer                                                                       | Error                    |
| ------------------------------------------------------------------------------------- | ------------------------ |
| `01` (wrong user name or password), `06` (not an originator of the account); 401, 403 | `SmsAuthenticationError` |
| `02` (not enough credits); 429                                                        | `SmsQuotaError`          |
| `10` (the message could not be sent now); 502, 503; not reached                       | `SmsUnavailableError`    |
| 400, another 4xx                                                                      | `SmsRejectedError`       |
| 408, 504; the client's or the call's time limit                                       | `SmsTimeoutError`        |
| `11` (an unknown error of Mobildev), another code or answer; another 5xx              | `SmsProviderError`       |

No known code names an invalid number, so no answer maps to `SmsInvalidNumberError`; a recipient
refused with a 4xx is a refused result (`SmsRejectedError`), the others are still sent.

Relied on: Mobildev's [integrator documentation](https://docs.mobildev.com/process/mobildev-api/entegrator)
(version 1.0, last changed 2025-03-26; read 2026-11-21) for the address `https://xmlapi.mobildev.com`
and the test address, UTF-8, the time zone UTC+3, the IP allow list, the `MainmsgBody` elements
(`Action` 0, `Mesgbody`, `Numbers` with at most 1,000 numbers, `AccountId`, `Originator`, `SDate`
as `ddMMyyyyHHmm`, `EDate`, `Encoding`, `MessageType`, `RecipientType`, `Tags`), the `ID:<id>`
answer, `MainReportRoot`, the HTTP statuses (400, 401, 403, 429, 500) and the rate limit (5,000
transactional sends a minute). The document gives no meaning for most elements and no list of the
answer codes. These were confirmed only from a working integration, not from public documents:
the root posted to `/`, `UserName` and `PassWord` in the XML, `Blacklist` `1`, the meanings of
`Encoding` (`0` GSM-7, `1` otherwise), `MessageType` (`N`, `C`) and `RecipientType` (`B`, `T`),
Turkish numbers as `90` and ten digits, the answer codes `01`, `02`, `06`, `10` and `11`, and the
credits query (`Action` 4). `EDate` as the end of the validity is inferred from its name and the
other Turkish gateways (Mutlucell's `bitis`); it is neither documented nor used by that
integration, so check it with the live test before relying on `validityMs`.

The same document describes a newer JSON API (`/v1/transactional/send` with an API key and an
HMAC-SHA256 signature in `X-Signature`, and OAuth2 for campaigns), but its request and answer are
shown inconsistently (both XML and JSON examples, placeholder answers); the driver stays on the XML
API until that is settled.

## Documents

Read on 2026-12-19, besides the documents each section above names:

- Mobildev's [integrator documentation](https://docs.mobildev.com/process/mobildev-api/entegrator),
  read again 2026-12-19: still version 1.0, last changed 2025-03-26.
  - The JSON API (sms-19) is still not settled. Its headers are given (`X-API-Key`,
    `X-Timestamp`, `X-Nonce`, `X-Signature`: the hex HMAC-SHA256 of
    `method\npath\ntimestamp\nnonce\nbody` with the API secret), but the body of
    `POST /v1/transactional/send` is shown as the XML `MainmsgBody` in "İstek Gövdesi", whose
    table documents `Action` only, and as JSON (`to`, `message`, in one example `template_id`) in
    the code examples; the answer is shown as the text `ID:<id>` in one place and as a JSON
    `success: true` in a test case; the answer of the status query is a heading, not a sample;
    the signature of the curl example is the placeholder `hesaplanacak_hmac`. Missing for a
    driver: one body (its fields and their types), one answer of a send and of an error, and how
    the id of a message is read from it.
  - Delivery reports (sms-290): only a query (`GET /v1/transactional/status/{message_id}`). The
    document names webhooks for the end of a campaign, the end of an API key and a withdrawn
    consent, "details from support", with no address field and no body; no push of delivery
    reports is described, so the driver reads none (`report` answers
    `leyyo.sms.report.unsupported`).
- BTK's board decision [2025/DK-YED/398](https://www.btk.gov.tr/s3/web-btk-site/7708c26c-5161-4919-8b3d-daa31d4ac8fb/2026/03/55cc1c4f-a85c-4505-8d76-43c2b3098046.pdf)
  of 2025-12-16, "Arayan Hat Bilgisi (CLI) Kullanımına İlişkin Usul ve Esaslarda Değişiklik"
  (found through the search of <https://www.btk.gov.tr/kurul-kararlari>), read 2026-12-19: it
  adds paragraph 3 to article 7 of the CLI rules, for the alphanumeric sender id of the messages
  of applications (A2P): (a) at least 3 and at most 11 characters; (b) not digits only, the
  allocated short numbers of the national numbering plan aside, and no alphanumeric characters
  used to imitate a number (its examples: `O` for `0`, `I` for `1`); (c) no space at its start or
  end, no two or more spaces in a row. In force since 2026-04-01 (its article 4).

## Tests

`smsSuite` and the driver's own checks run against a fake of the API on a local HTTP server
(`vitestKit.useHttpServer` of `@leyyo/test`) through `@leyyo/http-fetch`; no test reaches the
network.

`test/live.test.ts` reads the credits and sends one real SMS when these are set, and is skipped
otherwise; it prints no value:

```sh
SMS_MOBILDEV_USERNAME=<the user name> \
SMS_MOBILDEV_PASSWORD=<the password> \
SMS_MOBILDEV_TEST_TO=<the recipient, a Turkish number in E.164> \
SMS_MOBILDEV_FROM=<a header of the account> \
npx vitest run test/live.test.ts
```

`SMS_MOBILDEV_BASE_URL=https://test-xmlapi.mobildev.com` runs it against the test API, which
simulates the sending. The machine's IP must be allowed for the account.
