<!-- prettier-ignore-start -->
<!-- banner:start -->
```text
 ░███████ ░█████████████  ░███████
░██       ░██   ░██   ░██░██
 ░███████ ░██   ░██   ░██ ░███████
       ░██░██   ░██   ░██       ░██
 ░███████ ░██   ░██   ░██ ░███████

 ░███████ ░█████████████  ░███████ ░█████████████  ░███████  ░███████░███████  ░███████ ░████████  ░████████ ░███████ ░██░████
░██       ░██   ░██   ░██░██       ░██   ░██   ░██░██    ░██░██     ░██       ░██    ░██░██    ░██░██    ░██░██    ░██░███
 ░███████ ░██   ░██   ░██ ░███████ ░██   ░██   ░██░█████████ ░███████░███████ ░█████████░██    ░██░██    ░██░█████████░██
       ░██░██   ░██   ░██       ░██░██   ░██   ░██░██              ░██     ░██░██       ░██    ░██░██   ░███░██       ░██
 ░███████ ░██   ░██   ░██ ░███████ ░██   ░██   ░██ ░███████  ░███████░███████  ░███████ ░██    ░██ ░█████░██ ░███████ ░██
                                                                                                         ░██
                                                                                                   ░███████
```
<!-- banner:end -->
<!-- prettier-ignore-end -->

🟩 leyyo
🟩 sms
🟩 smsmessenger
🟩 south-africa
🟩 africa
🟩 http
🟩 experimental

🟦 typescript

🟥 x-be-component
🟥 x-mr-child

Stability: experimental, no stability promise yet.

# @leyyo/sms-smsmessenger

The [SMSMessenger](https://smsmessenger.co.za) driver of the Leyyo SMS senders: the REST API
(`POST /sms/send`) of the South African provider through `HttpClient` of `@leyyo/http`, without an
SDK. It extends `SmsBase` of `@leyyo/sms`, so it has the same `send`, setup, health check, metrics
and errors as every SMS driver. The application attaches an http-client provider
(`@leyyo/http-fetch`, `@leyyo/http-axios`).

```ts
import { FetchProvider } from '@leyyo/http-fetch';
import { SMS_SMSMESSENGER_CONFIG, SmsSmsmessenger } from '@leyyo/sms-smsmessenger';

FetchProvider.create().client({ timeoutMs: 30_000 }).attach();
SmsSmsmessenger.configure(SMS_SMSMESSENGER_CONFIG); // `main`, SMS_SMSMESSENGER_*
```

| Option          | `SMS_SMSMESSENGER_*` | Default                                           | What it is                                                                                                   |
| --------------- | -------------------- | ------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| `email`         | `EMAIL`              | required                                          | the e-mail address of the account, sent as the header `email`                                                |
| `apiToken`      | `API_TOKEN`          | required                                          | the API token of the "Developer settings" page, sent as the header `token`                                   |
| `campaign`      | `CAMPAIGN`           | none                                              | the campaign every message is counted under                                                                  |
| `reportSecret`  | `REPORT_SECRET`      | none                                              | the secret key of the "Developer settings" page, checked by `report`                                         |
| `baseUrl`       | `BASE_URL`           | `https://sms1.smsmessenger.co.za/app/api/rest/v1` | the address of the API with its path: a proxy, a test                                                        |
| `insecure`      | `INSECURE_REASON`    | none                                              | `{ reason }`: the exception from the transport policy of `@leyyo/core` for an `http://` baseUrl off loopback |
| `callTimeoutMs` | `CALL_TIMEOUT_MS`    | 1 minute                                          | one send; also the client's limit; `0` for none                                                              |
| `eager`         | `EAGER`              | off                                               | open the connection at start, not on its first send; `SMS_EAGER` wins over it                                |

An `http://` `baseUrl` off loopback is refused when the connection is attached, or at start for a
config (`leyyo.core.transport.refused`), not on its first call; `insecure: { reason }`
(`SMS_SMSMESSENGER_INSECURE_REASON`) or the trusted network of the deployment
(`TRANSPORT_TRUSTED_HOSTS`) lets it through; loopback needs neither.

`email`, `apiToken` and `baseUrl` are sealed, `apiToken` and `reportSecret` secret. A missing or
empty e-mail address or token stops the connect (`leyyo.sms.smsmessenger.missing-credentials`). The
client sends no correlation id and no baggage. `connectTimeoutMs` is not used: opening makes no
call. `from` is not used either: the API takes no sender, and a connection that gives one refuses
its messages.

SMSMessenger also takes the credentials in the address; the driver never sends them there, where
proxies and access logs keep them.

> Written from the provider's documentation and not tried on a real account yet: send one real
> message before you rely on it.

## How it sends

- **Connect** makes no call. **`ping`** reads the balance (`GET /account/balance`), which proves the
  credentials and sends nothing.
- **One recipient per call**, at most 4 at a time (`deliverEach`). `POST /sms/send-bulk` is not used:
  its answer names no number and its order is not documented, so an id could go to the wrong
  recipient.
- **JSON body**: `recipientNumber` (E.164 with `+`), `message`, the `campaign` of the connection and
  the `reference` as `dataField`, which SMSMessenger gives back with a report.
- **Refused before the call** (`SmsInvalidError` with the `field`):

  | What                                                                                   | `field`    |
  | -------------------------------------------------------------------------------------- | ---------- |
  | a sender, of the message or of the connection: the API has no field for it             | `from`     |
  | a `template`: the API has none                                                         | `template` |
  | a `sendAt`: the API's `dateToSend` names no time zone, so a message could go hours off | `send-at`  |
  | a `validityMs`: the API has no validity                                                | `validity` |

- **Dropped**: tags; the API has no field for them.
- **Answer**: `messageId` with an empty `error` is accepted. The two documented texts of an `error`
  are refused; anything else, also an unknown `error` beside an id, fails with `SmsProviderError`
  (`not-answered`) and leaves the recipient `unknown`: its message may have gone, so do not send it
  again blindly. The text of an unknown `error` is only in `sensitive`.
- **Encoding and length**: SMSMessenger picks the encoding, and its docs name no longest text; the
  `segments` are those the base counts.
- No retries (`docs/design.md`).

## Delivery reports

SMSMessenger posts a report to the address on the "Developer settings" page of the account. Give
the page's secret key as `reportSecret` (`SMS_SMSMESSENGER_REPORT_SECRET`); without it `report` is a
developer error (`leyyo.sms.smsmessenger.no-report-secret`).

- **Parameters**: read from the form body when it has a `checksum`, else from the query of the
  address, as the docs show them there. Give an address without a query of its own: its parameters
  would not match the checksum.
- **Checksum**: `checksum` is the HMAC-SHA1 of the other parameters, sorted by name, under the secret
  key. The two documentations of SMSMessenger differ: one signs the values as they are, the other
  URL-encoded. The driver takes either; both need the secret.
- **Age**: `nonce-date` is the time after which a report may not be used. Its time zone is not
  documented, so a report is refused once that time is over in every zone, up to 26 hours late. The
  driver keeps no list of the `nonce` values it has read: a report can come, or be replayed, twice.
- **Report**: `messageId`, and `status`: `DELIVERED` is `delivered`, `SENT` `sent`, `SCHEDULED`
  `queued`, `FAILED` and `FAILED_REFUNDED` `failed`, `FAILED_OPTOUT` (the recipient opted out)
  `rejected`, `UNKNOWN` and any other `unknown`. `to` and `at` are left out: the docs do not say
  whose number `from` is, nor the time zone of `date`.
- A reply (`message` without a `status`) is checked and answers no report.

## Errors

The code of the answer (`code`, else the documented text) first, also in a `200`, then the status
(`classOfStatus` of the base). The `reason` is `smsmessenger-<code>`:

| SMSMessenger code                                                        | Error                    |
| ------------------------------------------------------------------------ | ------------------------ |
| `2` (Invalid mobile number)                                              | `SmsInvalidNumberError`  |
| `3` (Message cannot be empty); another 4xx                               | `SmsRejectedError`       |
| 401, 403                                                                 | `SmsAuthenticationError` |
| 429                                                                      | `SmsQuotaError`          |
| 502, 503; not reached                                                    | `SmsUnavailableError`    |
| 408, 504; the client's or the call's time limit                          | `SmsTimeoutError`        |
| another code or `error` in a `200`; another 5xx; an answer without an id | `SmsProviderError`       |

An authentication or a quota error stops the send: the recipients not tried yet are `unsent`. The
docs name no answer for an account without credit, so it comes out by its status, not surely as
`SmsQuotaError`.

Relied on: the [REST API documentation](https://smsmessenger.co.za/api-documentation/), the
[getting started guide](https://sms1.smsmessenger.co.za/app/api) and the
[interactive API](https://sms1.smsmessenger.co.za/app/interactive-api), read 2026-12-28. The
checksum example of the first is a test of the driver; the one of the second does not follow from
the values and the key beside it.

## Tests

`smsSuite` and the driver's own checks run against a fake of the HTTP API on a local HTTP server
(`vitestKit.useHttpServer` of `@leyyo/test`) through `@leyyo/http-fetch`; no test reaches the
network. The South African numbers of the tests (`+27 70 000 000x`) are made up.

`test/live.test.ts` sends one real SMS when these are set, and is skipped otherwise; it prints no
value:

```sh
SMS_SMSMESSENGER_EMAIL=<the e-mail address of the account> \
SMS_SMSMESSENGER_API_TOKEN=<the API token> \
SMS_SMSMESSENGER_TEST_TO=<the recipient, E.164> \
npx vitest run test/live.test.ts
```
