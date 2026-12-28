<!-- prettier-ignore-start -->
<!-- banner:start -->
```text
 ░███████ ░█████████████  ░███████
░██       ░██   ░██   ░██░██
 ░███████ ░██   ░██   ░██ ░███████
       ░██░██   ░██   ░██       ░██
 ░███████ ░██   ░██   ░██ ░███████

          ░██                 ░██░██
          ░██                 ░██░██
 ░███████ ░████████ ░██    ░██░██░██    ░██░███████ ░█████████████  ░███████
░██    ░██░██    ░██░██    ░██░██░██   ░██░██       ░██   ░██   ░██░██
░█████████░██    ░██░██    ░██░██░███████  ░███████ ░██   ░██   ░██ ░███████
░██       ░███   ░██░██   ░███░██░██   ░██       ░██░██   ░██   ░██       ░██
 ░███████ ░██░█████  ░█████░██░██░██    ░██░███████ ░██   ░██   ░██ ░███████
```
<!-- banner:end -->
<!-- prettier-ignore-end -->

🟩 leyyo
🟩 sms
🟩 ebulksms
🟩 nigeria
🟩 africa
🟩 http
🟩 experimental

🟦 typescript

🟥 x-be-component
🟥 x-mr-child

Stability: experimental, no stability promise yet.

# @leyyo/sms-ebulksms

The [EbulkSMS](https://www.ebulksms.com) driver of the Leyyo SMS senders: the JSON API
(`POST /sendsms.json`) of the Nigerian provider through `HttpClient` of `@leyyo/http`, without an
SDK, the username and the API key of the account in the body of every message. It extends `SmsBase`
of `@leyyo/sms`, so it has the same `send`, setup, health check, metrics and errors as every SMS
driver. The application attaches an http-client provider (`@leyyo/http-fetch`,
`@leyyo/http-axios`).

```ts
import { FetchProvider } from '@leyyo/http-fetch';
import { SMS_EBULKSMS_CONFIG, SmsEbulksms } from '@leyyo/sms-ebulksms';

FetchProvider.create().client({ timeoutMs: 30_000 }).attach();
SmsEbulksms.configure(SMS_EBULKSMS_CONFIG); // `main`, SMS_EBULKSMS_*
```

A connection that also reaches numbers on the do-not-disturb (DND) list:

```ts
SmsEbulksms.named('alerts').configure({
  username: process.env.EBULKSMS_USERNAME ?? '',
  apiKey: process.env.EBULKSMS_API_KEY ?? '',
  from: 'Velo', // still required, though EbulkSMS shows its own sender
  dndSender: true,
});
```

| Option          | `SMS_EBULKSMS_*`  | Default                    | What it is                                                                                                         |
| --------------- | ----------------- | -------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| `username`      | `USERNAME`        | required                   | the username of the account, its e-mail address, sent as `username`                                                |
| `apiKey`        | `API_KEY`         | required                   | the API key of the account, sent as `apikey`                                                                       |
| `from`          | `FROM`            | none                       | the sender of the messages that give none: up to 11 characters, or a number of up to 14 digits; EbulkSMS needs one |
| `dndSender`     | `DND_SENDER`      | off                        | `dndsender: "1"`: also reach numbers on the DND list, under a fixed sender of EbulkSMS instead of `from`           |
| `baseUrl`       | `BASE_URL`        | `https://api.ebulksms.com` | the address of the API: a proxy, a test                                                                            |
| `insecure`      | `INSECURE_REASON` | none                       | `{ reason }`: the exception from the transport policy of `@leyyo/core` for an `http://` baseUrl off loopback       |
| `callTimeoutMs` | `CALL_TIMEOUT_MS` | 1 minute                   | one send; also the client's limit; `0` for none                                                                    |
| `eager`         | `EAGER`           | off                        | open the connection at start, not on its first send; `SMS_EAGER` wins over it                                      |

An `http://` `baseUrl` off loopback is refused when the connection is attached, or at start for a
config (`leyyo.core.transport.refused`), not on its first call; `insecure: { reason }`
(`SMS_EBULKSMS_INSECURE_REASON`) or the trusted network of the deployment
(`TRANSPORT_TRUSTED_HOSTS`) lets it through; loopback needs neither.

`username`, `apiKey` and `baseUrl` are sealed, `apiKey` secret. A missing or empty username or key
stops the connect (`leyyo.sms.ebulksms.missing-credentials`). They go only in the body, never in an
address. The client sends no correlation id, no baggage and no `Authorization`. `connectTimeoutMs`
is not used: opening makes no call.

> Written from the provider's documentation and not tried on a real account yet: send one real
> message before you rely on it.

## How it sends

- **Connect** and **`ping`** make no call: EbulkSMS reads the balance only with the key in the
  address (`/balance/<username>/<apikey>`), where logs would keep it. So a healthy `ping` does not
  prove the credentials; a wrong key shows on the first send.
- **One recipient per call**, at most 4 at a time (`deliverEach`). EbulkSMS takes many numbers in one
  call, but it only answers how many of them were valid, never which, so a dropped number would look
  accepted.
- **JSON body**: `sender`, `messagetext`, `flash` (`"0"`), the number without its `+` (as `msidn`,
  EbulkSMS's own spelling), an id of the driver (`msgid`) and `dndsender`.
- **Text**: at most 4 parts (612 characters). EbulkSMS documents no flag for Unicode and says nothing
  about characters outside GSM-7: the driver sends the text as it is; try such a text on your own
  number first.
- **Refused before the call** (`SmsInvalidError` with the `field`):

  | What                                               | `field`    |
  | -------------------------------------------------- | ---------- |
  | no sender, or a numeric one of more than 14 digits | `from`     |
  | a text of more than 4 parts                        | `text`     |
  | a `template`: the API takes a text                 | `template` |
  | a `sendAt`: the API sends at once                  | `send-at`  |
  | a `validityMs`: the API has no validity            | `validity` |

- **Dropped**: `reference` and `tags`.
- **Answer**: `SUCCESS` is an accepted message; its `messageId` is the `msgid` the driver made, 30
  hexadecimal digits. A `SUCCESS` that counts no valid number (`totalsent` `0`) is a refused
  recipient (`no-valid-recipient`). Any other answer with a `200` is an error; without a documented
  status it leaves the recipient `unknown`: its message may have gone, so do not send it again
  blindly.
- No retries (`docs/design.md`).

## Delivery reports

None: `report` is not supported. EbulkSMS calls no address. It only has reports to ask for
(`GET /getdlr.json`, with the `messageId` as `uniqueid`), which take the API key in the address, give
each report once and do not list their statuses, so the driver does not use them.

## Errors

The status of the answer first (`response.status`, with a `200`), then the HTTP status
(`classOfStatus` of the base); the status is the `reason`:

| EbulkSMS                                                                                                                     | Error                    |
| ---------------------------------------------------------------------------------------------------------------------------- | ------------------------ |
| `MISSING_USERNAME`, `MISSING_APIKEY`, `AUTH_FAILURE`; 401, 403                                                               | `SmsAuthenticationError` |
| `INSUFFICIENT_CREDIT`; 429                                                                                                   | `SmsQuotaError`          |
| `MISSING_RECIPIENT`, `INVALID_RECIPIENT`; a `SUCCESS` with `totalsent` `0`                                                   | `SmsInvalidNumberError`  |
| `INVALID_SENDER`, `MISSING_SENDER`, `INVALID_MESSAGE`, `MISSING_MESSAGE`, `INVALID_JSON`, `UNKNOWN_CONTENTTYPE`; another 4xx | `SmsRejectedError`       |
| 502, 503; not reached                                                                                                        | `SmsUnavailableError`    |
| 408, 504; the client's or the call's time limit                                                                              | `SmsTimeoutError`        |
| `UNKNOWN_ERROR`; another status, or none, in a `200`; another 5xx                                                            | `SmsProviderError`       |

Relied on: EbulkSMS's [JSON API](https://www.ebulksms.com/pages/json-api), its pages for the XML and
GET APIs, its FAQ and its API specification (version 1.7, 16 May 2025), read 2026-12-28. Left open by
them, and how the driver reads it:

- The HTTP status of an error: the documented status in the body wins, whatever the HTTP status.
- The longest text: 612 characters for JSON, 918 in the specification for XML and GET. The driver
  keeps the lower one.
- `totalsent`: "number of recipients" for JSON, "valid recipients" for the other two. A `0` is read as
  no valid number; an answer without it as accepted.
- The port: the page names 8443 for shared hosts, its addresses have none. The driver uses 443; give
  `baseUrl` for another.

## Tests

`smsSuite` and the driver's own checks run against a fake of the JSON API on a local HTTP server
(`vitestKit.useHttpServer` of `@leyyo/test`) through `@leyyo/http-fetch`; no test reaches the
network. The Nigerian numbers of the tests (`+234 800 000 00xx`) are made up.

`test/live.test.ts` sends one real SMS when these are set, and is skipped otherwise; it prints no
value:

```sh
SMS_EBULKSMS_USERNAME=<the username of the account> \
SMS_EBULKSMS_API_KEY=<the API key of the account> \
SMS_EBULKSMS_FROM=<the sender> \
SMS_EBULKSMS_TEST_TO=<the recipient, E.164> \
npx vitest run test/live.test.ts
```
