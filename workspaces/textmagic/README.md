<!-- prettier-ignore-start -->
<!-- banner:start -->
```text
 ░███████ ░█████████████  ░███████
░██       ░██   ░██   ░██░██
 ░███████ ░██   ░██   ░██ ░███████
       ░██░██   ░██   ░██       ░██
 ░███████ ░██   ░██   ░██ ░███████

   ░██                        ░██                                     ░██
   ░██                        ░██
░████████░███████░██    ░██░████████░█████████████  ░██████  ░████████░██ ░███████
   ░██  ░██    ░██░██  ░██    ░██   ░██   ░██   ░██      ░██░██    ░██░██░██    ░██
   ░██  ░█████████ ░█████     ░██   ░██   ░██   ░██ ░███████░██    ░██░██░██
   ░██  ░██       ░██  ░██    ░██   ░██   ░██   ░██░██   ░██░██   ░███░██░██    ░██
    ░████░███████░██    ░██    ░████░██   ░██   ░██ ░█████░██░█████░██░██ ░███████
                                                                   ░██
                                                             ░███████
```
<!-- banner:end -->
<!-- prettier-ignore-end -->

🟩 leyyo
🟩 sms
🟩 textmagic
🟩 united-kingdom
🟩 global
🟩 http
🟩 experimental

🟦 typescript

🟥 x-be-component
🟥 x-mr-child

Stability: experimental, no stability promise yet.

# @leyyo/sms-textmagic

The [Textmagic](https://www.textmagic.com) driver of the Leyyo SMS senders:
`POST /api/v2/messages` of its REST API v2 through `HttpClient` of `@leyyo/http`, without an SDK.
It extends `SmsBase` of `@leyyo/sms`, so it has the same `send`, setup, health check, metrics and
errors as every SMS driver. The application attaches an http-client provider
(`@leyyo/http-fetch`, `@leyyo/http-axios`).

```ts
import { FetchProvider } from '@leyyo/http-fetch';
import { SMS_TEXTMAGIC_CONFIG, SmsTextmagic } from '@leyyo/sms-textmagic';

FetchProvider.create().client({ timeoutMs: 30_000 }).attach();
SmsTextmagic.configure(SMS_TEXTMAGIC_CONFIG); // `main`, SMS_TEXTMAGIC_*
```

| Option          | `SMS_TEXTMAGIC_*` | Default                      | What it is                                                                                                   |
| --------------- | ----------------- | ---------------------------- | ------------------------------------------------------------------------------------------------------------ |
| `username`      | `USERNAME`        | required                     | the user name of the Textmagic account, sent as `X-TM-Username`                                              |
| `apiKey`        | `API_KEY`         | required                     | an API key of the REST API v2 (a v1 key does not work), sent as `X-TM-Key`                                   |
| `reportSecret`  | `REPORT_SECRET`   | none                         | the secret of the callback address (`?secret=...`), checked by `report`                                      |
| `baseUrl`       | `BASE_URL`        | `https://rest.textmagic.com` | the address of the API (a proxy, a test)                                                                     |
| `insecure`      | `INSECURE_REASON` | none                         | `{ reason }`: the exception from the transport policy of `@leyyo/core` for an `http://` baseUrl off loopback |
| `from`          | `FROM`            | the account's                | the sender of the messages that give none (a sender id or a number of the account)                           |
| `callTimeoutMs` | `CALL_TIMEOUT_MS` | 1 minute                     | one send; also the client's limit; `0` for none                                                              |
| `eager`         | `EAGER`           | off                          | open the connection at start, not on its first send; `SMS_EAGER` wins over it                                |

An `http://` `baseUrl` off loopback is refused when the connection is attached, or at start for a
config (`leyyo.core.transport.refused`); `insecure: { reason }` (`SMS_TEXTMAGIC_INSECURE_REASON`)
or the trusted network of the deployment (`TRANSPORT_TRUSTED_HOSTS`) lets it through; loopback
needs neither.

`username`, `apiKey` and `baseUrl` are sealed, `apiKey` and `reportSecret` secret. An empty user
name or API key stops the connect (`leyyo.sms.textmagic.missing-credentials`). The credentials go
in `X-TM-Username` and `X-TM-Key` on every call (the client's `signer`); the client sends no
correlation id and no baggage. `connectTimeoutMs` is not used: opening makes no call. `ping` calls
`GET /api/v2/ping`, which proves the credentials and sends nothing.

## How it sends

- **One recipient per call**: Textmagic answers a `messageId` only for a send to one number
  (`type: "message"`); several numbers get only a session id (`type: "session"`), over 1,000 a
  bulk id, while the delivery callbacks carry the id of each message. So a message to several goes
  as several calls, four at a time (`deliverEach` of the base), and every recipient gets the id its
  callbacks carry. A number Textmagic refuses (a 400 whose `errors.fields` names `phones`) is a
  refused result with its error class as `reason`; any other error stops the send; when every
  number is refused the first error is thrown. Textmagic allows 50 requests a second.
- **Body** (JSON): `text`, or `templateId` for a template; `phones` (E.164 without `+`); `from`
  (a sender id as given, a number without `+`; the account's default sender without one; Textmagic
  falls back to its default sender where the given one is not allowed); `referenceId`.
- **Scheduled** (`sendAt`): one call to every number, with `sendingTime` (UNIX seconds, so the
  account's time zone plays no part). The answer is a schedule id (`type: "schedule"`), the
  `messageId` of the send; the results carry no id of their own, so the callbacks of a scheduled
  message cannot be matched to its send by id.
- **Template**: a template with a numeric id and no values goes as `templateId`; Textmagic fills
  its dynamic fields from its own contacts, never from the request.
- **Refused before the call** (`SmsInvalidError` with the `field`):

  | What                                                      | `field`    |
  | --------------------------------------------------------- | ---------- |
  | a template with values, or with an id that is no integer  | `template` |
  | a `validityMs`: the request has no validity               | `validity` |
  | a text over 6 parts (`partsCount` of Textmagic is 1 to 6) | `text`     |

- **Dropped**: `tags` (the request takes none), and a `reference` that is not an integer of up to
  9 digits (`referenceId` is an integer); an integer reference goes as `referenceId` and comes
  back in the delivery callbacks.
- **Answer** (201): `{ id, href, type, messageId, sessionId, scheduleId, bulkId, chatId }`; the
  base counts the parts, as the answer has none. A 201 without the expected id is an error.
- No retries (`retry: false`), and Textmagic documents no idempotency key: a send that timed out
  may have gone; look it up (`GET /api/v2/messages`) before sending again.

## Delivery reports

`report` reads Textmagic's delivery status callbacks: a `POST` of the message resource as JSON
(a form is read the same), sent when a message reaches a final status. Textmagic signs no
callback, so the callback address carries a secret, `?secret=<reportSecret>` (`checkReportSecret`
of the base, compared in constant time): enter `https://<host>/<path>?secret=<value>` as the
"Callback URL for delivery notifications" on the API settings page of Textmagic. One report per
callback: `id`, `receiver` (with a `+` added), `status`, `rejectReason` as the reason of a failure
(the status itself without one), and `deliveredAt` (else `messageTime`) as its time. The statuses:
`q` (queued at Textmagic) and `s` (scheduled) are `queued`; `r`, `a` and `b` (at the operator)
`sent`; `d` `delivered`; `e` and `f` `failed`; `j` (rejected by the operator) and `g` (the contact
unsubscribed) `rejected`; `u` and any other `unknown`. Textmagic treats a callback that does not
get a `200 OK` as an invalid address.

## Errors

Textmagic's error answers carry the HTTP status as their `code`, a `message`, and for a failed
validation `errors` (`common` and `fields`); there is no code of its own, so the status decides
(`classOfStatus` of the base), with one exception:

| Textmagic                                                | Error                    |
| -------------------------------------------------------- | ------------------------ |
| 400 with `phones` in `errors.fields` (an invalid number) | `SmsInvalidNumberError`  |
| 401 ("Wrong username and token combination."), 403       | `SmsAuthenticationError` |
| another 400 (a failed validation), 404 and other 4xx     | `SmsRejectedError`       |
| 429 (over 50 requests a second)                          | `SmsQuotaError`          |
| 502, 503 (maintenance); Textmagic not reached            | `SmsUnavailableError`    |
| 408, 504; the client's or the call's time limit          | `SmsTimeoutError`        |
| 500 and other 5xx; a 201 without the expected id         | `SmsProviderError`       |

Relied on: [the Textmagic API documentation](https://docs.textmagic.com/) and its OpenAPI spec
([swagger.json](https://docs.textmagic.com/swagger.json)): "Getting started" (the base URL,
`X-TM-Username` and `X-TM-Key`), "Outbound Messages" (`POST /api/v2/messages`, its fields and
answer types, sending to over 1,000 numbers, the delivery status callback and the delivery status
codes), `GET /api/v2/ping`, "Response Codes" (the statuses and the error answers) and
"Restrictions and Limits" (E.164, 50 requests a second), read 2026-12-18. The docs give no codes
of their own (an insufficient balance has no documented answer, so it comes out by its status)
and no sender rules, so the driver takes letters, digits and spaces in a sender id
(`senderChars` is empty) and passes a number without its `+`. `sendingTime` is marked deprecated
in favour of `sendingDateTime` with `sendingTimezone`; the driver keeps the UNIX time, which needs
no time zone name.

## Tests

`smsSuite` and the driver's own checks run against a fake of the REST API on a local HTTP server
(`vitestKit.useHttpServer` of `@leyyo/test`) through `@leyyo/http-fetch`; no test reaches the
network.

`test/live.test.ts` sends one real SMS when these are set, and is skipped otherwise (it waits for
an account); it prints no value:

```sh
SMS_TEXTMAGIC_USERNAME=<user name> \
SMS_TEXTMAGIC_API_KEY=<API key> \
SMS_TEXTMAGIC_TEST_TO=<the recipient, E.164> \
npx vitest run test/live.test.ts
```

`SMS_TEXTMAGIC_FROM` sets the sender; without it the account's default sender is used.
