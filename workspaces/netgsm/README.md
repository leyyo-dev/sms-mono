<!-- prettier-ignore-start -->
<!-- banner:start -->
```text
 ░███████ ░█████████████  ░███████
░██       ░██   ░██   ░██░██
 ░███████ ░██   ░██   ░██ ░███████
       ░██░██   ░██   ░██       ░██
 ░███████ ░██   ░██   ░██ ░███████

                      ░██
                      ░██
░████████  ░███████░████████░████████ ░███████ ░█████████████
░██    ░██░██    ░██  ░██  ░██    ░██░██       ░██   ░██   ░██
░██    ░██░█████████  ░██  ░██    ░██ ░███████ ░██   ░██   ░██
░██    ░██░██         ░██  ░██   ░███       ░██░██   ░██   ░██
░██    ░██ ░███████    ░████░█████░██ ░███████ ░██   ░██   ░██
                                  ░██
                            ░███████
```
<!-- banner:end -->
<!-- prettier-ignore-end -->

🟩 leyyo
🟩 sms
🟩 netgsm
🟩 turkey
🟩 http
🟩 experimental

🟦 typescript

🟥 x-be-component
🟥 x-mr-child

Stability: experimental, no stability promise yet.

# @leyyo/sms-netgsm

The [Netgsm](https://www.netgsm.com.tr) driver of the Leyyo SMS senders: `POST /sms/v3/send` of
its SMS API v3 through `HttpClient` of `@leyyo/http`, with a Bearer token of its authorization API
(`POST /auth/v3/token`). It extends `SmsBase` of `@leyyo/sms`, so it has the same `send`, setup,
health check, metrics and errors as every SMS driver. The application attaches an http-client
provider (`@leyyo/http-fetch`, `@leyyo/http-axios`).

The driver uses the v3 API, Netgsm's current one; the older XML, GET and REST v2 APIs are not used.

```ts
import { FetchProvider } from '@leyyo/http-fetch';
import { SMS_NETGSM_CONFIG, SmsNetgsm } from '@leyyo/sms-netgsm';

FetchProvider.create().client({ timeoutMs: 30_000 }).attach();
SmsNetgsm.configure(SMS_NETGSM_CONFIG); // `main`, SMS_NETGSM_*
```

| Option          | `SMS_NETGSM_*`    | Default                         | What it is                                                                                                   |
| --------------- | ----------------- | ------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| `username`      | `USERNAME`        | required                        | the subscriber number (`312XXXXXXX`) or an API sub-user                                                      |
| `password`      | `PASSWORD`        | required                        | its password                                                                                                 |
| `iysFilter`     | `IYS_FILTER`      | Netgsm's (`NONE`)               | the İYS filter of commercial messages: `BRAND`, `RETAILER`, `BRAND_AND_RETAILER`                             |
| `encoding`      | `ENCODING`        | from the text                   | `DEFAULT`, `TURKISH` or `UNICODE` for every text                                                             |
| `partnerCode`   | `PARTNER_CODE`    | none                            | the partner (dealer) code Netgsm records                                                                     |
| `appName`       | `APP_NAME`        | none                            | the name of the sending application Netgsm records                                                           |
| `baseUrl`       | `BASE_URL`        | `https://ext-api.netgsm.com.tr` | the address of the API; `SMS_NETGSM_SANDBOX_URL` for the sandbox                                             |
| `insecure`      | `INSECURE_REASON` | none                            | `{ reason }`: the exception from the transport policy of `@leyyo/core` for an `http://` baseUrl off loopback |
| `from`          | `FROM`            | none                            | the sender of the messages that give none                                                                    |
| `callTimeoutMs` | `CALL_TIMEOUT_MS` | 1 minute                        | one send, the login included; also the client's limit; `0` for none                                          |
| `eager`         | `EAGER`           | off                             | open the connection at start, not on its first send; `SMS_EAGER` wins over it                                |
| `reportSecret`  | `REPORT_SECRET`   | none                            | the secret of the address of the delivery reports (`?secret=`); required by `report`                         |

Since 2026-12-02 (common-1660) an `http://` `baseUrl` off loopback is refused when the connection is attached, or at start for a config (`leyyo.core.transport.refused`), not on its first call; `insecure: { reason }` (`SMS_NETGSM_INSECURE_REASON`) or the trusted network of the deployment (`TRANSPORT_TRUSTED_HOSTS`) lets it through; loopback needs neither.

`username`, `password` and `baseUrl` are sealed; `password` and `reportSecret` are secrets. An empty user name or password stops the connect
(`leyyo.sms.netgsm.missing-credentials`). The client sends no correlation id and no baggage.
`connectTimeoutMs` is not used: opening makes no call.

## How it sends

- **Connect** makes no call. The first send logs in (`POST /auth/v3/token` with `username`,
  `password` and the scope `sms:send`); the token is kept and renewed 5 minutes before it ends
  (`expires_in`, a day), one login for concurrent sends. A send answered 401 forgets the token, so
  the next send logs in again; the send itself is not repeated. The refresh token is not used: a
  new login costs one call a day (Netgsm allows 30 logins a minute per IP). `ping` only checks
  that the connection is open.
- **Behaviour change (2026-12-25):** in the last 5 minutes of a token the sends go on with it and
  it is renewed beside them: a login that is down or slow fails no send while the token is valid
  (a warning; the next try 30 seconds later). A login that fails leaves the recipients `unsent`,
  no longer `unknown`, and one whose time ran out no longer fails the sends that joined it: they
  log in again (sms-t1123, sms-t1124, sms-t1127).
- **One job per message**: one record (`{ text, recipient }`) per recipient, at most 100
  (`SMS_NETGSM_MAX_RECIPIENTS`): Netgsm lists at most 100 refused records in its answer, so a
  larger message could not tell which recipients were refused.
- **Body**: `sender`, `messages`, `encoding`, `iysFilter`, `startAt` (`sendAt`), `stopAt`
  (`sendAt` or now, plus `validityMs`), `partnerCode`, `referenceId` (`reference`), `appName`.
  Times are written on the wall clock of Istanbul with its offset (`2026-09-10T09:00:00+03:00`).
- **Templates** (2026-12-18, sms-13): a message with a `template` goes to
  `POST /sms/v3/send/template` with `templates`, one entry per recipient
  (`{ templateId, recipient, params }`): the template's id as a number, its `data` as `params`
  (the names of the template's `${name}` placeholders). The text is Netgsm's, so `encoding` goes
  only when the options force one; the other fields are those of a text. Netgsm takes 1 to 20
  entries a call. List the account's templates and their ids in Netgsm's panel or with
  `GET /sms/v3/templates`.
- **Numbers**: E.164 as it is (`+905XXXXXXXXX`, `+4915...`), the API's standard form. A number
  abroad needs the account's permission for abroad; without it the record is refused
  (`NO_INTERNATIONAL_PERMISSION`).
- **Sender**: an alphanumeric header as it is (it must match a header of the account exactly, case
  included), or the account's subscriber number given in E.164 (`+90...`), sent without `+90`.
- **Character set**: `encoding` of the options, else from the text: `DEFAULT` when it is GSM-7,
  `TURKISH` when only the Turkish letters `çğışĞİŞ` are outside GSM-7, else `UNICODE`. `DEFAULT`
  would turn Turkish letters into Latin ones (`ş` to `s`).
- **Refused before the call** (`SmsInvalidError` with the `field`):

  | What                                                                                                                    | `field`    |
  | ----------------------------------------------------------------------------------------------------------------------- | ---------- |
  | no sender, a short code, or a phone number that is not Turkish                                                          | `from`     |
  | a sender id that breaks BTK's rule: fewer than 3 characters, two spaces in a row, digits with `O` or `I` in their place | `from`     |
  | a `template` whose id is not a number                                                                                   | `template` |
  | more than 100 recipients, or more than 20 with a template                                                               | `to`       |
  | a `validityMs` above 21 hours (Netgsm cuts the window between `startAt` and `stopAt` to 21 hours)                       | `validity` |
  | a `sendAt` more than 18 months ahead                                                                                    | `send-at`  |

- **Dropped**: `tags` (the API keeps none) and a `reference` longer than 50 characters (the limit
  of `referenceId`). Netgsm stretches a window shorter than 5 minutes (10 minutes from 1,000
  records) without an error.
- **Answer**: the `jobId` is the message's `messageId`; the records of `rejectedItems` (by their
  `index`) are refused results with Netgsm's `reason` (`INVALID_RECIPIENT`, `MESSAGE_TOO_LONG`,
  `NO_INTERNATIONAL_PERMISSION`, ...), the others accepted.
- **Parts**: the answer has no count, so `segments` is the base's count, with the Turkish shift
  table (`shiftTable`), as `TURKISH` sends it: `çğışĞİŞ` take two septets, 155 in one part and 149
  in each of more (sms-t630).
- **Sender ids**: letters, digits and spaces only (no `senderChars`): Netgsm's API and its SDK
  check no characters and publish no list. The header must match the registered one exactly,
  case included (`GET /senders` lists them).
- **BTK's rule for sender ids** (2026-12-19, sms-22): since 2026-04-01 the alphanumeric sender
  id of an application's message in Turkey has 3 to 11 characters, does not start or end with a
  space, has no two spaces in a row, and has no letters standing in for the digits of a number
  (`O` for `0`, `I` for `1`). A `from` that breaks it is refused before the call
  (`SmsInvalidError`, `field` `from`); the `from` of the options stops the connect
  (`leyyo.sms.netgsm.wrong-sender-id`). The decision judges the intent of such letters, which code
  cannot: the driver refuses only an id made of digits, `O` and `I` alone (`O85O3O5I`), never a
  name with those letters (`OTO KIOSK 1`). An id of digits only never reaches the driver: the
  base reads it as a short code or a phone number.
- No retries (`docs/design.md`).

## Delivery reports

`report` reads Netgsm's delivery report webhook (2026-12-19, sms-290): a JSON body
`{ numbers: [...] }` with one entry per recipient, pushed in groups to the address registered with
`POST /sms/v3/webhooks/report` (one address per account). Netgsm signs no push, so the address
carries the secret: register `https://.../sms/netgsm?secret=<reportSecret>`
(`SMS_NETGSM_REPORT_SECRET`); a push with another secret or none is refused
(`SmsReportSignatureError`), and without a `reportSecret` no report is read
(`leyyo.sms.report.no-secret`). Netgsm can also send one header line of the account's choice with
every push (`headers` of the registration); the driver does not check it, the application's
endpoint may.

- `messageId` is `jobid`, the `jobId` of a send (its `messageId`); `to` is the recipient in E.164
  (Netgsm writes a Turkish number as ten digits; another form without `+` is left out, since its
  form is not documented).
- `status`: `1` is `delivered`; `2` (not delivered), `4`, `11`, `12`, `17` and `18` are `failed`;
  `3`, `8`, `13`, `14`, `15`, `16`, `19`, `20` and `22` (a wrong number, refused by the operator,
  a duplicate, no credit, the black list, İYS, NTS, no permission for abroad) are `rejected`;
  another code is `unknown`. `providerStatus` is the code as text.
- `reason`: `errorCode` for a `status` of `2` (`111` timeout, `112`, `113`, `114`, `115`, `116`
  unknown subscriber, `117`, `119`), else the `status` code.
- `at`: `deliveredDate`, which Netgsm writes on the clock of Turkey (UTC+3), in ISO 8601 (UTC).
- Only finished messages are pushed, so no report is `queued` or `sent`. Any 2xx answer takes the
  reports; Netgsm sends a failed push no second time (`GET /sms/v3/report` still has them).

## Errors

The `code` of Netgsm's answer first, then the status (`classOfStatus` of the base):

| Netgsm `code`                                                                                                                                                                                                                                                                                                                                                                     | Error                    |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------ |
| `UNAUTHENTICATED`, `FORBIDDEN`, `REJECTED_HEADER` (sender not registered), `REJECTED_IYS`; `RATE_LIMITED` with `sending is suspended for this account`; at login `invalid_credentials`, `login_not_permitted`, `api_access_denied`, `ip_not_allowed`, `country_not_allowed`, `account_inactive`, `service_not_activated`, `sub_user_not_permitted`, `validation_failed`; 401, 403 | `SmsAuthenticationError` |
| `NO_DELIVERABLE_MESSAGES` when every reason is `INVALID_RECIPIENT` or `NO_INTERNATIONAL_PERMISSION`                                                                                                                                                                                                                                                                               | `SmsInvalidNumberError`  |
| `NO_DELIVERABLE_MESSAGES` for other reasons, `INVALID_REQUEST`, `INVALID_SEND_WINDOW`; another 4xx                                                                                                                                                                                                                                                                                | `SmsRejectedError`       |
| `RATE_LIMITED`; at login `rate_limited`, `too_many_failed_attempts`; 429                                                                                                                                                                                                                                                                                                          | `SmsQuotaError`          |
| `SERVICE_UNAVAILABLE`; at login `service_misconfigured`, `service_unavailable`; 502, 503; not reached                                                                                                                                                                                                                                                                             | `SmsUnavailableError`    |
| 408, 504; the client's or the call's time limit                                                                                                                                                                                                                                                                                                                                   | `SmsTimeoutError`        |
| `INTERNAL_ERROR`; another 5xx; an answer without a `jobId` or a token                                                                                                                                                                                                                                                                                                             | `SmsProviderError`       |

Relied on: [Send SMS](https://api-docs.netgsm.com.tr/sms/sending/send-sms/) (`sender` up to 35
characters, `messages[].recipient` forms, `encoding` values and limits, `iysFilter`, `startAt` /
`stopAt` with an offset, 18 months, the 21-hour window, `referenceId` up to 50, `partnerCode`,
`appName`, the 202 answer with `jobId` and up to 100 `rejectedItems`, every error code and
message), [Create token](https://api-docs.netgsm.com.tr/auth/token/create-token/) (`username`,
`password`, `scope`, `access_token`, `expires_in`, the login error codes and limits) and
[the OpenAPI definition](https://api-docs.netgsm.com.tr/openapi/sms-v3.yaml), read 2026-11-21.

## Documents

Read on 2026-12-19, besides the documents each section above names:

- Netgsm's [SMS API v3 documents](https://api-docs.netgsm.com.tr/) and their
  [OpenAPI definition](https://api-docs.netgsm.com.tr/openapi/sms-v3.yaml), read 2026-12-19: they
  now have a webhook for delivery reports
  ([register](https://api-docs.netgsm.com.tr/sms/webhooks/register-report-webhook/): `POST /sms/v3/webhooks/report` with `url` and an optional `headers` line, one per account, 409 for a
  second; the callback `deliveryReport` with `ReportWebhookPayload`: `numbers[]` of `jobid`,
  `number`, `status`, `operator`, `msglen`, `deliveredDate`, `errorCode`, `referansID`, the tables
  of `status` and `errorCode`, the times on the clock of Turkey, any 2xx as the answer, no second
  try). The form of `number` is shown only as ten digits (`5XXXXXXXXX`); how a number abroad is
  written there is not documented.
- BTK's board decision [2025/DK-YED/398](https://www.btk.gov.tr/s3/web-btk-site/7708c26c-5161-4919-8b3d-daa31d4ac8fb/2026/03/55cc1c4f-a85c-4505-8d76-43c2b3098046.pdf)
  of 2025-12-16, "Arayan Hat Bilgisi (CLI) Kullanımına İlişkin Usul ve Esaslarda Değişiklik"
  (found through the search of <https://www.btk.gov.tr/kurul-kararlari>), read 2026-12-19: it
  adds paragraph 3 to article 7 of the CLI rules, for the alphanumeric sender id of the messages
  of applications (A2P): (a) at least 3 and at most 11 characters; (b) not digits only, the
  allocated short numbers of the national numbering plan aside, and no alphanumeric characters
  used to imitate a number (its examples: `O` for `0`, `I` for `1`); (c) no space at its start or
  end, no two or more spaces in a row. In force since 2026-04-01 (its article 4).

## Tests

`smsSuite` and the driver's own checks run against a fake of the SMS and authorization APIs on a
local HTTP server (`vitestKit.useHttpServer` of `@leyyo/test`) through `@leyyo/http-fetch`; no
test reaches the network.

`test/live.test.ts` sends one real SMS when these are set, and is skipped otherwise; it prints no
value:

```sh
SMS_NETGSM_USERNAME=<the subscriber number or an API sub-user> \
SMS_NETGSM_PASSWORD=<its password> \
SMS_NETGSM_FROM=<a header of the account> \
SMS_NETGSM_TEST_TO=<the recipient, E.164> \
npx vitest run test/live.test.ts
```

`SMS_NETGSM_BASE_URL=https://ext-sandbox.netgsm.com.tr` runs it against Netgsm's sandbox.
