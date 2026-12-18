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
 ░███████ ░█████████████  ░███████░████████░███████
░██       ░██   ░██   ░██░██         ░██  ░██    ░██
 ░███████ ░██   ░██   ░██ ░███████   ░██  ░██    ░██
       ░██░██   ░██   ░██       ░██  ░██  ░██    ░██
 ░███████ ░██   ░██   ░██ ░███████    ░████░███████
```
<!-- banner:end -->
<!-- prettier-ignore-end -->

🟩 leyyo
🟩 sms
🟩 smsto
🟩 cyprus
🟩 global
🟩 http
🟩 experimental

🟦 typescript

🟥 x-be-component
🟥 x-mr-child

Stability: experimental, no stability promise yet.

# @leyyo/sms-smsto

The [SMS.to](https://sms.to) driver of the Leyyo SMS senders: `POST /sms/send` of its SMS API
through `HttpClient` of `@leyyo/http`, without an SDK. It extends `SmsBase` of `@leyyo/sms`, so it
has the same `send`, setup, health check, metrics and errors as every SMS driver. The application
attaches an http-client provider (`@leyyo/http-fetch`, `@leyyo/http-axios`).

```ts
import { FetchProvider } from '@leyyo/http-fetch';
import { SMS_SMSTO_CONFIG, SmsSmsto } from '@leyyo/sms-smsto';

FetchProvider.create().client({ timeoutMs: 30_000 }).attach();
SmsSmsto.configure(SMS_SMSTO_CONFIG); // `main`, SMS_SMSTO_*
```

| Option          | `SMS_SMSTO_*`     | Default              | What it is                                                                                                   |
| --------------- | ----------------- | -------------------- | ------------------------------------------------------------------------------------------------------------ |
| `apiKey`        | `API_KEY`         | required             | the API key of the account, sent as a Bearer token                                                           |
| `callbackUrl`   | `CALLBACK_URL`    | the account's        | `callback_url`: where SMS.to posts the status updates; JSON when it ends in `#json`, else a form             |
| `bypassOptout`  | `BYPASS_OPTOUT`   | SMS.to's (`false`)   | `bypass_optout`: send also to recipients who opted out                                                       |
| `reportSecret`  | `REPORT_SECRET`   | none                 | the secret of the callback address (`?secret=...`), checked by `report`                                      |
| `baseUrl`       | `BASE_URL`        | `https://api.sms.to` | the address of the API (a proxy, a test)                                                                     |
| `insecure`      | `INSECURE_REASON` | none                 | `{ reason }`: the exception from the transport policy of `@leyyo/core` for an `http://` baseUrl off loopback |
| `from`          | `FROM`            | the account's        | the sender of the messages that give none (`sender_id`)                                                      |
| `callTimeoutMs` | `CALL_TIMEOUT_MS` | 1 minute             | one send; also the client's limit; `0` for none                                                              |
| `eager`         | `EAGER`           | off                  | open the connection at start, not on its first send; `SMS_EAGER` wins over it                                |

An `http://` `baseUrl` off loopback is refused when the connection is attached, or at start for a
config (`leyyo.core.transport.refused`); `insecure: { reason }` (`SMS_SMSTO_INSECURE_REASON`) or
the trusted network of the deployment (`TRANSPORT_TRUSTED_HOSTS`) lets it through; loopback needs
neither.

`apiKey` and `baseUrl` are sealed, `apiKey` and `reportSecret` secret. An empty API key stops the
connect (`leyyo.sms.smsto.missing-credentials`). The client sends no correlation id and no
baggage. `connectTimeoutMs` is not used: opening makes no call, and `ping` only checks that the
connection is open (SMS.to's balance call is on another host, `auth.sms.to`).

## How it sends

- **One recipient per call**: SMS.to answers a `message_id` only for a send to one number (a list
  of up to 2,000 gets only a `campaign_id`, while the status callbacks carry the id of each
  message), so a message to several goes as several calls, four at a time (`deliverEach` of the
  base), and every recipient gets the id its callbacks carry. A number SMS.to refuses (a 422 whose
  invalid field is `to`) is a refused result with its error class as `reason`; any other error
  stops the send; when every number is refused the first error is thrown.
- **Body** (JSON): `message`, `to` (E.164, as given), `sender_id` (the message's or the
  connection's sender, as given; the account's default without one), `callback_url`,
  `bypass_optout`.
- **Scheduled** (`sendAt`): one call in the personalized form, the one SMS.to schedules:
  `messages: [{ message, to }]` for every recipient, `scheduled_for` on the UTC wall clock
  (`YYYY-MM-DD HH:MM:SS`, to the second) and `timezone: "UTC"`, so the account's time zone plays no
  part. The answer is a `campaign_id`, the `messageId` of the send; the results carry no id of
  their own, so the callbacks of a scheduled message cannot be matched to its send by id.
- **Refused before the call** (`SmsInvalidError` with the `field`):

  | What                                                                           | `field`    |
  | ------------------------------------------------------------------------------ | ---------- |
  | a `template`: the SMS API has no templates                                     | `template` |
  | a `validityMs`: the request has no validity                                    | `validity` |
  | a scheduled message to more than 2,000 recipients (`SMS_SMSTO_MAX_RECIPIENTS`) | `to`       |

- **Dropped**: `reference` and `tags` (the send request takes neither).
- **Answer** (200): `{ success: true, message_id }` (or `campaign_id`); the base counts the parts,
  as the answer has none. A 200 with `success: false` is an error, mapped by its text.
- No retries (`retry: false`), and SMS.to documents no idempotency key: a send that timed out may
  have gone; look it up with `GET /v2/messages?to=...&created_at_from=...` before sending again.

## Delivery reports

`report` reads SMS.to's status callbacks, a form by default and JSON for a callback address ending
in `#json` (told apart by `Content-Type`). SMS.to signs no callback, so the callback address
carries a secret, `?secret=<reportSecret>` (`checkReportSecret` of the base, compared in constant
time): give SMS.to `https://<host>/<path>?secret=<value>` (with `#json` at the end for JSON) as
`callbackUrl` or as the account's default callback address. One report per callback: `messageId`,
`phone` (with a `+` added when missing), `status`, and `errorCode` as the reason of a failure (the
status itself without one). `SENT` is `sent`, `DELIVERED` `delivered`, `FAILED` `failed`;
`REJECTED`, `NO_FUNDS` and `UNSUBSCRIBED` are `rejected`; `EXPIRED` is `unknown` (SMS.to: sent to
the network, but no final delivery flag came back, so it may have arrived); any other status is
`unknown`. A callback of another channel (`channel` other than `sms`, e.g. Viber) or of the Verify
API (`type` other than `messaging`) gives no report. SMS.to retries a callback that did not get a
200 within 3 seconds, so a report may come twice.

## Errors

SMS.to's error answers carry no code, only a text (`{ success: false, message, data, errors }`);
the known texts first, then a 422 of `to`, then the status (`classOfStatus` of the base):

| SMS.to                                                                                     | Error                    |
| ------------------------------------------------------------------------------------------ | ------------------------ |
| "Invalid API Key or Token"; 401, 403; 412 (the request's IP is not on the key's allowlist) | `SmsAuthenticationError` |
| 422 with `to` in `data` (an invalid recipient)                                             | `SmsInvalidNumberError`  |
| another 400, 404, 422 (an invalid field) and other 4xx                                     | `SmsRejectedError`       |
| "Your balance is not enough ..." (400), "Too Many Attempts." (429); 429                    | `SmsQuotaError`          |
| 502, 503; SMS.to not reached                                                               | `SmsUnavailableError`    |
| 408, 504; the client's or the call's time limit                                            | `SmsTimeoutError`        |
| 500 and other 5xx; a 200 without `success: true` and its id                                | `SmsProviderError`       |

Relied on: [the SMS.to API documentation](https://developers.sms.to/) (its Postman collection:
"Send single message", "Send campaign message" (up to 2,000 numbers, `campaign_id`), "Send
personalized messages", "Schedule sending messages" (`scheduled_for`, `timezone`), "Get messages",
the "Webhook" section (the callback fields, `#json`, the 3-second rule and the retries) and "Error
Code Responses" (400, 401, 403, 404, 405, 412, 422, 429, 500, the insufficient balance text)),
[the SMS statuses](https://support.sms.to/support/solutions/articles/43000513531) and
[the send SMS API examples](https://sms.to/blog/send-sms-api-code-examples/) (Bearer
authentication, `callback_url`, the statuses of a callback, looking a send up after a timeout),
read 2026-12-18. The docs give no sender rules beyond "they depend on the country", so the driver
takes letters, digits and spaces in a sender id (`senderChars` is empty) and passes a number as
it is.

## Tests

`smsSuite` and the driver's own checks run against a fake of the SMS API on a local HTTP server
(`vitestKit.useHttpServer` of `@leyyo/test`) through `@leyyo/http-fetch`; no test reaches the
network.

`test/live.test.ts` sends one real SMS when these are set, and is skipped otherwise (it waits for
an account); it prints no value:

```sh
SMS_SMSTO_API_KEY=<API key> \
SMS_SMSTO_TEST_TO=<the recipient, E.164> \
npx vitest run test/live.test.ts
```

`SMS_SMSTO_FROM` sets the sender; without it the account's default sender is used.
