<!-- prettier-ignore-start -->
<!-- banner:start -->
```text
.d8888b  88888b.d88b.  .d8888b
88K      888 "888 "88b 88K
"Y8888b. 888  888  888 "Y8888b.
     X88 888  888  888      X88
 88888P' 888  888  888  88888P'

                                888 888               888
                                888 888               888
                                888 888               888
.d8888b   .d88b.  88888b.   .d88888 88888b.  888  888 88888b.
88K      d8P  Y8b 888 "88b d88" 888 888 "88b 888  888 888 "88b
"Y8888b. 88888888 888  888 888  888 888  888 888  888 888  888
     X88 Y8b.     888  888 Y88b 888 888  888 Y88b 888 888 d88P
 88888P'  "Y8888  888  888  "Y88888 888  888  "Y88888 88888P"
```
<!-- banner:end -->
<!-- prettier-ignore-end -->

🟩 leyyo
🟩 sms
🟩 sendhub
🟩 united-states
🟩 north-america
🟩 http
🟩 experimental

🟦 typescript

🟥 x-be-component
🟥 x-mr-child

Stability: experimental, no stability promise yet.

# @leyyo/sms-sendhub

The [SendHub](https://www.sendhub.com) driver of the Leyyo SMS senders: `POST /v1/messages` of its
REST API through `HttpClient` of `@leyyo/http`, without an SDK, the username and the API key of a line
as Basic. SMS only, to numbers with the country code 1 (`+1` and 10 digits). It extends `SmsBase` of `@leyyo/sms`, so it has the same `send`, setup, health
check, metrics and errors as every SMS driver. The application attaches an http-client provider
(`@leyyo/http-fetch`, `@leyyo/http-axios`).

```ts
import { FetchProvider } from '@leyyo/http-fetch';
import { SMS_SENDHUB_CONFIG, SmsSendhub } from '@leyyo/sms-sendhub';

FetchProvider.create().client({ timeoutMs: 30_000 }).attach();
SmsSendhub.configure(SMS_SENDHUB_CONFIG); // `main`, SMS_SENDHUB_*
```

| Option          | `SMS_SENDHUB_*`   | Default                   | What it is                                                                                                   |
| --------------- | ----------------- | ------------------------- | ------------------------------------------------------------------------------------------------------------ |
| `username`      | `USERNAME`        | required                  | the username of the line ("My Settings"), the user of Basic                                                  |
| `apiKey`        | `API_KEY`         | required                  | the API key of the line ("My Settings"), the password of Basic                                               |
| `baseUrl`       | `BASE_URL`        | `https://api.sendhub.com` | the address of the API: a proxy, a test                                                                      |
| `insecure`      | `INSECURE_REASON` | none                      | `{ reason }`: the exception from the transport policy of `@leyyo/core` for an `http://` baseUrl off loopback |
| `callTimeoutMs` | `CALL_TIMEOUT_MS` | 1 minute                  | one send; also the client's limit; `0` for none                                                              |
| `eager`         | `EAGER`           | off                       | open the connection at start, not on its first send; `SMS_EAGER` wins over it                                |

An `http://` `baseUrl` off loopback is refused when the connection is attached, or at start for a
config (`leyyo.core.transport.refused`), not on its first call; `insecure: { reason }`
(`SMS_SENDHUB_INSECURE_REASON`) or the trusted network of the deployment
(`TRANSPORT_TRUSTED_HOSTS`) lets it through; loopback needs neither.

All three of `username`, `apiKey` and `baseUrl` are sealed, `apiKey` secret. A missing or empty
username or key stops the connect (`leyyo.sms.sendhub.missing-credentials`). SendHub also takes the
credentials in the address; the driver never sends them there. There is no `from`: a message goes
from the number of the line, so another sender is another connection. The client sends no correlation id and no baggage. `connectTimeoutMs` is not used: opening
makes no call.

> Written from the provider's documentation and not tried on a real account yet: send one real
> message before you rely on it.

## How it sends

- **Connect** and **`ping`** make no call: every call counts against the monthly API limit of the plan,
  so a health check would use it up. A wrong key shows on the first send.
- **One call per recipient** (`deliverEach`, a few side by side), although a call takes 25 contacts:
  SendHub answers one `message_id` for all of them. A send to many numbers uses as many API calls.
- **JSON body**: `contacts` (the one phone number, E.164), `text`, `scheduled_at` (`sendAt` in UTC,
  `2026-04-13T15:29:40+0000`, rounded up to the second). Attachments and groups are not sent.
- **Refused before the call** (`SmsInvalidError` with the `field`):

  | What                                                            | `field`    |
  | --------------------------------------------------------------- | ---------- |
  | a `from`: a message goes from the number of the line            | `from`     |
  | a number that is not `+1` and 10 digits; then the whole message | `to`       |
  | a `template`: the API has no templates                          | `template` |
  | a text over 1600 characters (`SMS_SENDHUB_MAX_TEXT_LENGTH`)     | `text`     |
  | a `validityMs`: the request has no validity                     | `validity` |

- **Dropped**: `reference`, `tags`.
- **Answer**: accepted when it has a `message_id` and its `contacts` name the number; else an
  `SmsProviderError` (`not-answered`), the recipient `unknown`. Accepted means queued by SendHub.
- A recipient refused by itself lets the others go on; an error about the account, the plan or the
  server stops the send, and the recipients not started are `unsent`.
- No retries (`docs/design.md`): a send that timed out may have gone.

## Delivery reports

SendHub documents none, so `report` is not supported (`leyyo.sms.report.unsupported`). A line has a
webhook address (`sms_webhook_url`) in its settings, but the documentation does not say what is sent
to it.

## Errors

SendHub answers errors as `{ error, status }`, without codes. The `status` of the body counts first
(also in a `200`), then the one of HTTP:

| SendHub status                                                          | Error                    |
| ----------------------------------------------------------------------- | ------------------------ |
| 401, 403                                                                | `SmsAuthenticationError` |
| 400, a wrong number too; another 4xx                                    | `SmsRejectedError`       |
| 420 (the monthly API limit of the plan, or a plan without the API); 429 | `SmsQuotaError`          |
| 502, 503; not reached                                                   | `SmsUnavailableError`    |
| 408, 504; the client's or the call's time limit                         | `SmsTimeoutError`        |
| another 5xx; an answer that cannot be read                              | `SmsProviderError`       |

Relied on: [the API v1 documentation](https://integrations.sendhub.com/SendHub-API-v1-Documentation.html),
read 2026-12-28. Not documented: an error for an invalid number, whether a send saves the number as a
contact of the line, and what becomes of a message to a contact that opted out (`blocked` in the
answer): SendHub gives it an id, so it counts as accepted.

## Tests

`smsSuite` and the driver's own checks run against a fake of the HTTP API on a local HTTP server
(`vitestKit.useHttpServer` of `@leyyo/test`) through `@leyyo/http-fetch`; no test reaches the
network.

`test/live.test.ts` sends one real SMS when these are set, and is skipped otherwise; it prints no
value:

```sh
SMS_SENDHUB_USERNAME=<the username of the line> \
SMS_SENDHUB_API_KEY=<its API key> \
SMS_SENDHUB_TEST_TO=<the recipient, +1 and 10 digits> \
npx vitest run test/live.test.ts
```
