<!-- prettier-ignore-start -->
<!-- banner:start -->
```text
 ░███████ ░█████████████  ░███████
░██       ░██   ░██   ░██░██
 ░███████ ░██   ░██   ░██ ░███████
       ░██░██   ░██   ░██       ░██
 ░███████ ░██   ░██   ░██ ░███████

                    ░██░██                                ░██
                    ░██░██                                ░██
 ░███████  ░███████ ░██░██ ░███████ ░██    ░██░████████░████████
░██    ░██░██    ░██░██░██░██       ░██    ░██░██    ░██  ░██
░██       ░█████████░██░██ ░███████ ░██    ░██░██    ░██  ░██
░██    ░██░██       ░██░██       ░██░██   ░███░██    ░██  ░██
 ░███████  ░███████ ░██░██ ░███████  ░█████░██░██    ░██   ░████
                                           ░██
                                     ░███████
```
<!-- banner:end -->
<!-- prettier-ignore-end -->

🟩 leyyo
🟩 sms
🟩 cellsynt
🟩 sweden
🟩 europe
🟩 http
🟩 experimental

🟦 typescript

🟥 x-be-component
🟥 x-mr-child

Stability: experimental, no stability promise yet.

# @leyyo/sms-cellsynt

The [Cellsynt](https://www.cellsynt.com) driver of the Leyyo SMS senders: `POST /sms.php` of its
HTTP SMS gateway (`https://se-1.cellsynt.net`) through `HttpClient` of `@leyyo/http`, the user
name and password in the form body, never in the address. It extends `SmsBase` of `@leyyo/sms`,
so it has the same `send`, setup, health check, metrics and errors as every SMS driver. The
application attaches an http-client provider (`@leyyo/http-fetch`, `@leyyo/http-axios`).

```ts
import { FetchProvider } from '@leyyo/http-fetch';
import { SMS_CELLSYNT_CONFIG, SmsCellsynt } from '@leyyo/sms-cellsynt';

FetchProvider.create().client({ timeoutMs: 30_000 }).attach();
SmsCellsynt.configure(SMS_CELLSYNT_CONFIG); // `main`, SMS_CELLSYNT_*
```

| Option          | `SMS_CELLSYNT_*`  | Default                     | What it is                                                                                                   |
| --------------- | ----------------- | --------------------------- | ------------------------------------------------------------------------------------------------------------ |
| `username`      | `USERNAME`        | required                    | the account's user name, received when the account was set up                                                |
| `password`      | `PASSWORD`        | required                    | the account's password                                                                                       |
| `baseUrl`       | `BASE_URL`        | `https://se-1.cellsynt.net` | the address of the gateway (a proxy, a test)                                                                 |
| `reportSecret`  | `REPORT_SECRET`   | none                        | the secret of the delivery report address (`?secret=`), checked by `report`                                  |
| `insecure`      | `INSECURE_REASON` | none                        | `{ reason }`: the exception from the transport policy of `@leyyo/core` for an `http://` baseUrl off loopback |
| `from`          | `FROM`            | the account's default       | the sender of the messages that give none                                                                    |
| `callTimeoutMs` | `CALL_TIMEOUT_MS` | 1 minute                    | one send; also the client's limit; `0` for none                                                              |
| `eager`         | `EAGER`           | off                         | open the connection at start, not on its first send; `SMS_EAGER` wins over it                                |

An `http://` `baseUrl` off loopback is refused when the connection is attached, or at start for a
config (`leyyo.core.transport.refused`), not on its first call; `insecure: { reason }`
(`SMS_CELLSYNT_INSECURE_REASON`) or the trusted network of the deployment
(`TRANSPORT_TRUSTED_HOSTS`) lets it through; loopback needs neither. Cellsynt still takes plain
`http` for compatibility, but asks for `https`.

`username`, `password` and `baseUrl` are sealed. An empty user name or password stops the connect
(`leyyo.sms.cellsynt.missing-credentials`). The client sends no correlation id, no baggage and no
`Authorization` header. `connectTimeoutMs` is not used: opening makes no call.

## How it sends

- **Connect** makes no call, nor does `ping` (it only checks that the connection is open): the
  gateway has no free call.
- **POST, not GET**: the gateway takes the same parameters by `GET` or `POST`; the driver posts a
  form (`application/x-www-form-urlencoded`), so the password never stands in an address that
  logs and proxies keep.
- **One request per recipient** (`deliverEach`, 4 at a time): `destination` takes up to 25,000
  numbers, comma separated, but the answer to several numbers is not documented (one tracking id
  per part is), so a tracking id could not be tied to its recipient.
- **Form**: `username`, `password`, `destination` (the number with `00` in place of `+`), `type`,
  `charset` (`UTF-8`), `text`, `allowconcat` (the parts the base counted), `originatortype` with
  `originator` (the sender), `expiry` (`validityMs` from now, as a Unix time in seconds, rounded
  up; an operator may cut it to its own limit).
- **Type**: `text` for a GSM-7 text, `unicode` for any other (70 characters, 67 a part).
- **Sender**: an alphanumeric sender is `alpha` (at most 11 characters; Cellsynt guarantees only
  `a-z`, `A-Z`, `0-9`), a phone number `numeric` without its `+`, a short code `shortcode`.
  Without a sender none is sent and the account's default applies.
- **Refused before the call** (`SmsInvalidError` with the `field`):

  | What                                               | `field`    |
  | -------------------------------------------------- | ---------- |
  | a `template`: Cellsynt has none                    | `template` |
  | a `sendAt`: the gateway has no scheduled sending   | `send-at`  |
  | a text of more than 6 parts (918 GSM-7, 402 UCS-2) | `text`     |

- **Dropped**: `reference` and `tags` (the gateway takes neither).
- **Answer**: `OK: <trackingid>` and, for a long SMS, one tracking id per part, comma separated.
  The first is the recipient's `messageId`, their count its `segments`. An answer that is neither
  `OK:` nor `Error:` fails with `SmsProviderError`.
- No retries (`docs/design.md`); Cellsynt says an `Error:` answer must never be sent again.

## Delivery reports

`report` reads the reports Cellsynt sends to the address set in its web interface: an HTTP `GET`
with `trackingid`, `status` and `destination` in the query (a form body is read too). Cellsynt
signs no report, so the address carries a secret: set it with `?secret=<reportSecret>`
(`SMS_CELLSYNT_REPORT_SECRET`). `buffered` is `queued`, `delivered` `delivered`, `failed`
`failed` (also when `expiry` ran out). The `messageId` is the tracking id of one part: a long SMS
gets a report per part, and only the first part's id is the `messageId` of the send. The report
has no time. Cellsynt promises no report for every message.

## Errors

The error text of the answer (`Error: <text>`, also inside a `200`) first, then the status
(`classOfStatus` of the base):

| Cellsynt answer                                                                     | Error                    |
| ----------------------------------------------------------------------------------- | ------------------------ |
| `Error: Out of credits`; 429                                                        | `SmsQuotaError`          |
| an error text naming the user name or the password (undocumented wording); 401, 403 | `SmsAuthenticationError` |
| an error text naming `destination` (`Error: Parameter destination must be set`)     | `SmsInvalidNumberError`  |
| any other `Error:` text (a permanent error of a parameter); another 4xx             | `SmsRejectedError`       |
| 502, 503; not reached                                                               | `SmsUnavailableError`    |
| 408, 504; the client's or the call's time limit                                     | `SmsTimeoutError`        |
| another 5xx; an answer that is neither `OK:` nor `Error:`                           | `SmsProviderError`       |

The error text (at most 64 characters) is the `reason` of the error, and of a refused recipient.

Relied on: [Cellsynt SMS gateway, HTTP interface](<https://www.cellsynt.com/pdf/Cellsynt_SMS_gateway_HTTP_interface_(English).pdf>)
(the address, `GET` or `POST`, every parameter, 25,000 numbers a request, `allowconcat` up to 6,
`expiry` as a Unix time, the `OK:` and `Error:` answers, `Out of credits`, the delivery report
parameters and statuses) and the [API integration page](https://www.cellsynt.com/en/sms/api-integration),
read 2026-12-18.

## Tests

`smsSuite` and the driver's own checks run against a fake of the gateway on a local HTTP server
(`vitestKit.useHttpServer` of `@leyyo/test`) through `@leyyo/http-fetch`; no test reaches the
network.

`test/live.test.ts` sends one real SMS when these are set, and is skipped otherwise; it prints no
value:

```sh
SMS_CELLSYNT_USERNAME=<the user name> \
SMS_CELLSYNT_PASSWORD=<the password> \
SMS_CELLSYNT_TEST_TO=<the recipient, E.164> \
npx vitest run test/live.test.ts
```

`SMS_CELLSYNT_FROM` sets the sender.
