<!-- prettier-ignore-start -->
<!-- banner:start -->
```text
                                                  ░██   ░██      ░██
                                                        ░██      ░██
 ░███████ ░█████████████  ░███████ ░█████████████ ░██░████████░████████░███████
░██       ░██   ░██   ░██░██░██████░██   ░██   ░██░██   ░██      ░██  ░██    ░██
 ░███████ ░██   ░██   ░██ ░███████ ░██   ░██   ░██░██   ░██      ░██  ░██    ░██
       ░██░██   ░██   ░██       ░██░██   ░██   ░██░██   ░██      ░██  ░██    ░██
 ░███████ ░██   ░██   ░██ ░███████ ░██   ░██   ░██░██    ░████    ░████░███████
```
<!-- banner:end -->
<!-- prettier-ignore-end -->

🟩 leyyo
🟩 sms
🟩 mitto
🟩 switzerland
🟩 global
🟩 http
🟩 experimental

🟦 typescript

🟥 x-be-component
🟥 x-mr-child

Stability: experimental, no stability promise yet.

# @leyyo/sms-mitto

The [Mitto](https://www.mitto.ch) driver of the Leyyo SMS senders: `POST /sms` of its SMS API
through `HttpClient` of `@leyyo/http`, without an SDK. It extends `SmsBase` of `@leyyo/sms`, so it
has the same `send`, setup, health check, metrics and errors as every SMS driver. The application
attaches an http-client provider (`@leyyo/http-fetch`, `@leyyo/http-axios`).

```ts
import { FetchProvider } from '@leyyo/http-fetch';
import { SMS_MITTO_CONFIG, SmsMitto } from '@leyyo/sms-mitto';

FetchProvider.create().client({ timeoutMs: 30_000 }).attach();
SmsMitto.configure(SMS_MITTO_CONFIG); // `main`, SMS_MITTO_*
```

| Option          | `SMS_MITTO_*`     | Default                     | What it is                                                                                                   |
| --------------- | ----------------- | --------------------------- | ------------------------------------------------------------------------------------------------------------ |
| `apiKey`        | `API_KEY`         | required                    | the API key of the account, sent in `X-Mitto-API-Key`                                                        |
| `from`          | `FROM`            | none                        | the sender of the messages that give none; Mitto needs a sender                                              |
| `callbackUrl`   | `CALLBACK_URL`    | the account's               | `callback`: where Mitto sends the delivery reports of every message                                          |
| `reportSecret`  | `REPORT_SECRET`   | none                        | the secret of the callback address (`?secret=...`), checked by `report`                                      |
| `baseUrl`       | `BASE_URL`        | `https://rest.mittoapi.com` | the address of the API (a regional host such as `https://rest-fra.mittoapi.net`, a proxy, a test)            |
| `insecure`      | `INSECURE_REASON` | none                        | `{ reason }`: the exception from the transport policy of `@leyyo/core` for an `http://` baseUrl off loopback |
| `callTimeoutMs` | `CALL_TIMEOUT_MS` | 1 minute                    | one send; also the client's limit; `0` for none                                                              |
| `eager`         | `EAGER`           | off                         | open the connection at start, not on its first send; `SMS_EAGER` wins over it                                |

An `http://` `baseUrl` off loopback is refused when the connection is attached, or at start for a
config (`leyyo.core.transport.refused`); `insecure: { reason }` (`SMS_MITTO_INSECURE_REASON`) or
the trusted network of the deployment (`TRANSPORT_TRUSTED_HOSTS`) lets it through; loopback needs
neither.

`apiKey` and `baseUrl` are sealed, `apiKey` and `reportSecret` secret. An empty API key stops the
connect (`leyyo.sms.mitto.missing-credentials`). Mitto also takes calls only from addresses on the
account's IP whitelist: a call from another address fails as an authentication error. The client
sends no correlation id and no baggage. `connectTimeoutMs` is not used: opening makes no call, and
`ping` only checks that the connection is open (the API has no free call; the usage call needs the
account name).

## How it sends

- **One recipient per call**: `POST /sms` takes one number (`/smsbulk` takes a list but answers
  ids without saying whose), so a message to several goes as several calls, four at a time
  (`deliverEach` of the base), and every recipient gets the id its delivery reports carry. A
  number Mitto refuses (`responseCode` 7 or 8) is a refused result with `mitto-<code>` as its
  `reason`; any other error stops the send; when every number is refused the first error is
  thrown.
- **Body** (JSON): `from` (an alphanumeric sender as given, a number without its `+`), `to` (E.164
  without `+`), `text`, `type` (`Unicode` for a text the base counts as UCS-2, else `GSM`),
  `reference` (Mitto returns it in the delivery reports), `validity` (minutes, rounded up, at least
  1; Mitto's default is 2,880, and the shorter of it and the operator's applies), `callback`.
- **Refused before the call** (`SmsInvalidError` with the `field`):

  | What                                                                                                  | `field`    |
  | ----------------------------------------------------------------------------------------------------- | ---------- |
  | a `template`: the SMS API has no templates                                                            | `template` |
  | a `sendAt`: the request has no time to send at                                                        | `send-at`  |
  | no sender (Mitto requires `from`), a sender shorter than 3 characters, a number longer than 14 digits | `from`     |

- **Dropped**: `tags` (the request takes none).
- **Answer** (200): `{ id, timestamp, responseCode: 0, responseText, textLength }`; for a long text
  the `id` is the first part's. The base counts the parts, as the answer has none. A
  `responseCode` other than `0` is an error, also inside a 200.
- No retries (`retry: false`), and Mitto documents no idempotency key: a send that timed out may
  have gone.

## Delivery reports

`report` reads Mitto's delivery reports: by default a GET to the callback address with the fields
in its query (`msgid`, `sendtime`, `status`, `receiver`, `mcc`, `mnc`, `cost`, `errorcode`,
`sendtimestamp`, `reference`); a POST with a JSON or form body (told apart by `Content-Type`)
reads the same, its keys in any case (`MsgId`, `ErrorCode`). Mitto signs no report, so the
callback address carries a secret, `?secret=<reportSecret>` (`checkReportSecret` of the base,
compared in constant time): give Mitto `https://<host>/<path>?secret=<value>` as `callbackUrl` or
as the account's callback address (Mitto must whitelist it). A callback address whose field names
were changed in the account's template (`ID=~msgid~`) is not read; keep Mitto's own names.

One report per callback: `msgid`, `receiver` (with a `+` added), `status`, `sendtimestamp` as
`at`, and `errorcode` as the reason of a failure (the status itself when it is `0` or missing).
`SENT` and `BUFFERED` (held at the SMSC, tried again for up to 48 hours) are `sent`, `DELIVERED`
`delivered`, `UNDELIVERED` `failed`, `FAILED` (rejected by the operator) `rejected`, `EXPIRED`
`expired`; any other status is `unknown`. A callback without `msgid` gives no report.

## Errors

Mitto's answer carries a `responseCode`; the codes first, then the HTTP status (`classOfStatus` of
the base):

| Mitto                                                                                                                | Error                    |
| -------------------------------------------------------------------------------------------------------------------- | ------------------------ |
| 401, 403 (the key, an address off the IP whitelist)                                                                  | `SmsAuthenticationError` |
| `responseCode` 7 (empty receiver), 8 (invalid receiver)                                                              | `SmsInvalidNumberError`  |
| `responseCode` 2 (type), 3 (empty text), 4 (characters the type cannot carry), 5, 6 (sender); 400, 404 and other 4xx | `SmsRejectedError`       |
| 429                                                                                                                  | `SmsQuotaError`          |
| 502, 503; Mitto not reached                                                                                          | `SmsUnavailableError`    |
| 408, 504; the client's or the call's time limit                                                                      | `SmsTimeoutError`        |
| `responseCode` 1 (internal error) or an unknown one; 500 and other 5xx; a 200 without an `id`                        | `SmsProviderError`       |

Relied on: [the SMS API](https://docs.mitto.ch/sms-api/) (`POST /sms`, `X-Mitto-API-Key`, the IP
whitelist, callbacks per account or per request), [the SMS API reference](https://docs.mitto.ch/sms-bulk-sms-api-reference/)
(the hosts, the request and answer fields, the response codes, the callback fields, the delivery
error codes and statuses) and [the SMS use cases](https://docs.mitto.ch/sms-use-cases/) (the
answer's `id`, `reference`, the callback in the request, GET and POST reports), read 2026-12-18.
The docs give no HTTP statuses for the SMS endpoints, no rate limits and no length limit beyond
long messages, and name both `rest.mittoapi.com` and `rest.mittoapi.net` (with regional hosts);
the driver uses the first and takes the others as `baseUrl`.

## Tests

`smsSuite` and the driver's own checks run against a fake of the SMS API on a local HTTP server
(`vitestKit.useHttpServer` of `@leyyo/test`) through `@leyyo/http-fetch`; no test reaches the
network.

`test/live.test.ts` sends one real SMS when these are set, and is skipped otherwise (it waits for
an account and a whitelisted address); it prints no value:

```sh
SMS_MITTO_API_KEY=<API key> \
SMS_MITTO_FROM=<the sender> \
SMS_MITTO_TEST_TO=<the recipient, E.164> \
npx vitest run test/live.test.ts
```
