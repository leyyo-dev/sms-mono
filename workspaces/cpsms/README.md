<!-- prettier-ignore-start -->
<!-- banner:start -->
```text
 ░███████ ░█████████████  ░███████
░██       ░██   ░██   ░██░██
 ░███████ ░██   ░██   ░██ ░███████
       ░██░██   ░██   ░██       ░██
 ░███████ ░██   ░██   ░██ ░███████

 ░███████ ░████████  ░███████ ░█████████████  ░███████
░██    ░██░██    ░██░██       ░██   ░██   ░██░██
░██       ░██    ░██ ░███████ ░██   ░██   ░██ ░███████
░██    ░██░███   ░██       ░██░██   ░██   ░██       ░██
 ░███████ ░██░█████  ░███████ ░██   ░██   ░██ ░███████
          ░██
          ░██
```
<!-- banner:end -->
<!-- prettier-ignore-end -->

🟩 leyyo
🟩 sms
🟩 cpsms
🟩 denmark
🟩 europe
🟩 http
🟩 experimental

🟦 typescript

🟥 x-be-component
🟥 x-mr-child

Stability: experimental, no stability promise yet.

# @leyyo/sms-cpsms

The [CPSMS.dk](https://www.cpsms.dk) driver of the Leyyo SMS senders: `POST /v2/send` of its HTTP
API through `HttpClient` of `@leyyo/http`, without an SDK, the username and an API key of the
account as Basic. It extends `SmsBase` of `@leyyo/sms`, so it has the same `send`, setup, health
check, metrics and errors as every SMS driver. The application attaches an http-client provider
(`@leyyo/http-fetch`, `@leyyo/http-axios`).

```ts
import { FetchProvider } from '@leyyo/http-fetch';
import { SMS_CPSMS_CONFIG, SmsCpsms } from '@leyyo/sms-cpsms';

FetchProvider.create().client({ timeoutMs: 30_000 }).attach();
SmsCpsms.configure(SMS_CPSMS_CONFIG); // `main`, SMS_CPSMS_*
```

| Option          | `SMS_CPSMS_*`     | Default                | What it is                                                                                                      |
| --------------- | ----------------- | ---------------------- | --------------------------------------------------------------------------------------------------------------- |
| `username`      | `USERNAME`        | required               | the username of the account, the user of Basic                                                                  |
| `apiKey`        | `API_KEY`         | required               | an API key of the account ("INDSTILLINGER -> API"), the password of Basic                                       |
| `from`          | `FROM`            | the account's sender   | the sender of the messages that give none; without it the account needs a default one ("Standard afsendernavn") |
| `callbackUrl`   | `CALLBACK_URL`    | none                   | `dlr_url`: where CPSMS.dk sends the delivery reports, with `?secret=...` in it                                  |
| `reportSecret`  | `REPORT_SECRET`   | none                   | the secret of the callback address (`?secret=...`), checked by `report`                                         |
| `baseUrl`       | `BASE_URL`        | `https://api.cpsms.dk` | the address of the API: a proxy, a test                                                                         |
| `insecure`      | `INSECURE_REASON` | none                   | `{ reason }`: the exception from the transport policy of `@leyyo/core` for an `http://` baseUrl off loopback    |
| `callTimeoutMs` | `CALL_TIMEOUT_MS` | 1 minute               | one send; also the client's limit; `0` for none                                                                 |
| `eager`         | `EAGER`           | off                    | open the connection at start, not on its first send; `SMS_EAGER` wins over it                                   |

An `http://` `baseUrl` off loopback is refused when the connection is attached, or at start for a
config (`leyyo.core.transport.refused`), not on its first call; `insecure: { reason }`
(`SMS_CPSMS_INSECURE_REASON`) or the trusted network of the deployment (`TRANSPORT_TRUSTED_HOSTS`)
lets it through; loopback needs neither.

`username`, `apiKey` and `baseUrl` are sealed, `apiKey`, `callbackUrl` and `reportSecret` secret. A
missing or empty username or key stops the connect (`leyyo.sms.cpsms.missing-credentials`). An
account with IP validation takes calls only from its listed addresses; another one fails as an
authentication error. The client sends no correlation id and no baggage. `connectTimeoutMs` is not
used: opening makes no call.

> Written from the provider's documentation and not tried on a real account yet: send one real
> message before you rely on it.

## How it sends

- **Connect** makes no call. **`ping`** reads the SMS points of the account
  (`GET /v2/creditvalue`), which proves the credentials and sends nothing.
- **One request per message**: `to` is the list of every recipient, the country code and the number
  without `+`. CPSMS.dk documents no most recipients, so the driver sets no limit.
- **Message id**: CPSMS.dk answers no id, so the driver makes one for every send (32 hex digits),
  the `messageId` of the send and of its delivery reports; a recipient has none of its own.
- **JSON body**: `message`, `format` (`UNICODE` for a text the base counts as UCS-2, else `GSM`; in
  the `GSM` format CPSMS.dk removes the characters it cannot send), `from` (a phone number without
  its `+`), `timestamp` (`sendAt` in UNIX seconds), `reference` and `dlr_url`. `encoding` (UTF-8 by
  default) and `flash` are not sent.
- **`reference`**: the message's own when it has at most 32 characters, else the id of the send.
  CPSMS.dk shows it in its log and deletes a scheduled SMS by it (`/v2/deletesms`).
- **Refused before the call** (`SmsInvalidError` with the `field`):

  | What                                                                                                                   | `field`    |
  | ---------------------------------------------------------------------------------------------------------------------- | ---------- |
  | a `template`: the API has no templates                                                                                 | `template` |
  | a text of more than 10 parts (1530 GSM-7 characters, 670 Unicode; `SMS_CPSMS_MAX_PARTS`), which CPSMS.dk would shorten | `text`     |
  | a `validityMs`: the request has no validity                                                                            | `validity` |

- **Dropped**: `tags`, a `reference` longer than 32 characters.
- **Answer**: `success` lists the numbers sent to with their parts (`smsAmount`, the `segments`),
  `error` those that failed with a `code`; a `207` has both. They are matched by number. A failed
  recipient is refused with the code as its `reason`; one the answer names in neither list is
  refused with `not-answered` when others were sent to, and it may still have got the message.
- **Nothing sent**: the send fails with the class the errors share, `SmsRejectedError` when they
  differ, and `SmsProviderError` (every recipient `unknown`) when one is a server error or an
  unknown code, or when a recipient is missing from the answer.
- No retries (`docs/design.md`): a send that timed out may have gone.

## Delivery reports

`report` reads the delivery reports CPSMS.dk sends as a GET of `callbackUrl`
(`SMS_CPSMS_CALLBACK_URL`), which goes with every message as `dlr_url`. CPSMS.dk signs none, so the
address carries a secret, `https://<host>/<path>?secret=<reportSecret>`, compared in constant time.
The driver appends `id=<the id of the send>`, and CPSMS.dk `status` and `receiver`; its docs show
them after a `?`, so a second `?` in the address is read as `&` (write one of the secret itself as
`%3F`).

One report per call: `id` as `messageId`, the same for every recipient of a send, so a report is
told apart by its `to` (`receiver`). Status 1 is `delivered`, 2 (failed) and 8 (abandoned) `failed`
with the status as the `reason`, 4 (buffered) `sent`, any other `unknown`. A report has no time, so
`at` is left out; one without `id` gives no report.

## Errors

The `code` of the answer first (also in a `200`), then the status:

| CPSMS.dk code                                                                           | Error                    |
| --------------------------------------------------------------------------------------- | ------------------------ |
| `401` (username or key), `403` (IP validation)                                          | `SmsAuthenticationError` |
| `409` (the length of a number and its country code do not match)                        | `SmsInvalidNumberError`  |
| `400`, `404`, `406`; another 4xx                                                        | `SmsRejectedError`       |
| `402` (not enough points); 429                                                          | `SmsQuotaError`          |
| 502, 503; not reached                                                                   | `SmsUnavailableError`    |
| 408, 504; the client's or the call's time limit                                         | `SmsTimeoutError`        |
| `500`, another code in a `200` or `207`; another 5xx; an answer that names no recipient | `SmsProviderError`       |

A wrong number may also come as `400` ("Phone number should be specified as a number"); CPSMS.dk's
messages vary, so the driver does not read them, and it is an `SmsRejectedError`.

Relied on: [the API documentation](https://api.cpsms.dk/documentation/index.html) ("Send", "SMS
credit", "Errors"), read 2026-12-28. Its table says of `409` only "Nothing to return based on posted
data"; the meaning above is the one of its example of a send. Not documented: the most recipients
of a request, a rate limit, how far ahead a send may be scheduled, whether 1530 characters also hold
for `UNICODE` (taken as 10 parts), and the address of a report when `dlr_url` has a query. Not
checked on an account yet.

## Tests

`smsSuite` and the driver's own checks run against a fake of the HTTP API on a local HTTP server
(`vitestKit.useHttpServer` of `@leyyo/test`) through `@leyyo/http-fetch`; no test reaches the
network.

`test/live.test.ts` sends one real SMS when these are set, and is skipped otherwise; it prints no
value:

```sh
SMS_CPSMS_USERNAME=<the username of the account> \
SMS_CPSMS_API_KEY=<an API key of the account> \
SMS_CPSMS_TEST_TO=<the recipient, E.164> \
npx vitest run test/live.test.ts
```

`SMS_CPSMS_FROM` sets the sender.
