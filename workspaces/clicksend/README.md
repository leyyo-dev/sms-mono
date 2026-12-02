<!-- prettier-ignore-start -->
<!-- banner:start -->
```text
 ░███████ ░█████████████  ░███████
░██       ░██   ░██   ░██░██
 ░███████ ░██   ░██   ░██ ░███████
       ░██░██   ░██   ░██       ░██
 ░███████ ░██   ░██   ░██ ░███████

          ░██░██          ░██                                           ░██
          ░██             ░██                                           ░██
 ░███████ ░██░██ ░███████ ░██    ░██░███████  ░███████ ░████████  ░████████
░██    ░██░██░██░██    ░██░██   ░██░██       ░██    ░██░██    ░██░██    ░██
░██       ░██░██░██       ░███████  ░███████ ░█████████░██    ░██░██    ░██
░██    ░██░██░██░██    ░██░██   ░██       ░██░██       ░██    ░██░██   ░███
 ░███████ ░██░██ ░███████ ░██    ░██░███████  ░███████ ░██    ░██ ░█████░██
```
<!-- banner:end -->
<!-- prettier-ignore-end -->

🟩 leyyo
🟩 sms
🟩 clicksend
🟩 http
🟩 experimental

🟦 typescript

🟥 x-be-component
🟥 x-mr-child

Stability: experimental, no stability promise yet.

# @leyyo/sms-clicksend

The [ClickSend](https://www.clicksend.com) driver of the Leyyo SMS senders: `POST /v3/sms/send` of
its REST API v3 through `HttpClient` of `@leyyo/http`, without ClickSend's SDK. It extends
`SmsBase` of `@leyyo/sms`, so it has the same `send`, setup, health check, metrics and errors as
every SMS driver. The application attaches an http-client provider (`@leyyo/http-fetch`,
`@leyyo/http-axios`).

```ts
import { FetchProvider } from '@leyyo/http-fetch';
import { SMS_CLICKSEND_CONFIG, SmsClicksend } from '@leyyo/sms-clicksend';

FetchProvider.create().client({ timeoutMs: 30_000 }).attach();
SmsClicksend.configure(SMS_CLICKSEND_CONFIG); // `main`, SMS_CLICKSEND_*
```

| Option          | `SMS_CLICKSEND_*` | Default                      | What it is                                                                                                   |
| --------------- | ----------------- | ---------------------------- | ------------------------------------------------------------------------------------------------------------ |
| `username`      | `USERNAME`        | required                     | the API username, the user of Basic                                                                          |
| `apiKey`        | `API_KEY`         | required                     | the API key, the password of Basic                                                                           |
| `source`        | `SOURCE`          | none                         | `source` of every message: the name of the application                                                       |
| `baseUrl`       | `BASE_URL`        | `https://rest.clicksend.com` | the address of the API (a proxy, a test)                                                                     |
| `insecure`      | `INSECURE_REASON` | none                         | `{ reason }`: the exception from the transport policy of `@leyyo/core` for an `http://` baseUrl off loopback |
| `from`          | `FROM`            | none                         | the sender of the messages that give none                                                                    |
| `callTimeoutMs` | `CALL_TIMEOUT_MS` | 1 minute                     | one send; also the client's limit; `0` for none                                                              |
| `eager`         | `EAGER`           | off                          | open the connection at start, not on its first send; `SMS_EAGER` wins over it                                |

Since 2026-12-02 (common-1660) an `http://` `baseUrl` off loopback is refused when the connection is attached, or at start for a config (`leyyo.core.transport.refused`), not on its first call; `insecure: { reason }` (`SMS_CLICKSEND_INSECURE_REASON`) or the trusted network of the deployment (`TRANSPORT_TRUSTED_HOSTS`) lets it through; loopback needs neither.

`username`, `apiKey` and `baseUrl` are sealed. An empty `username` or `apiKey` stops the connect
(`leyyo.sms.clicksend.missing-credentials`). The client sends no correlation id and no baggage.
`connectTimeoutMs` is not used: opening makes no call.

## How it sends

- **Connect** makes no call, and `ping` only checks that the connection is open.
- **One call** carries a message object per recipient (up to 1,000), all with the same text.
- **Message**: `to` (E.164), `from` (the message's or the connection's sender; without one,
  ClickSend's default sender of the country), `body`, `schedule` (`sendAt` in Unix seconds,
  rounded up), `custom_string` (the `reference`), `source` from the options.
- **Refused before the call** (`SmsInvalidError` with the `field`):

  | What                                                                                                              | `field`    |
  | ----------------------------------------------------------------------------------------------------------------- | ---------- |
  | a `template`: the send takes a body only                                                                          | `template` |
  | a `validityMs`: a ClickSend message has no validity                                                               | `validity` |
  | more than 1,000 recipients                                                                                        | `to`       |
  | an alphanumeric `from` with a space or shorter than 3 characters (an alpha tag is 3 to 11 letters, digits or `+`) | `from`     |

- **Dropped**: `tags`.
- **Answer**: `data.messages[]`, in the order sent: `status` `SUCCESS` is accepted, with its
  `message_id` and `message_parts` (`segments`); any other status (`INVALID_RECIPIENT`,
  `COUNTRY_NOT_ENABLED`, ...) is a refused result with the status as `reason`. ClickSend gives no
  id of the whole call, so the first accepted `message_id` is the message's `messageId`. When
  every recipient is refused, the send fails with the class of the first status (below), else
  `SmsRejectedError`; a `200` without messages fails with the class of its `response_code`, else
  `SmsProviderError`.
- No retries (`docs/design.md`).

## Errors

The `response_code` of ClickSend's envelope (or a message's `status`) first, then the status
(`classOfStatus` of the base):

| ClickSend code                                                                                                                                     | Error                    |
| -------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------ |
| `INVALID_CREDENTIALS`, `MISSING_CREDENTIALS`, `ACCOUNT_NOT_ACTIVATED`, `INVALID_SENDER_ID`, `REGISTRATION_NEEDED`, `COUNTRY_NOT_ENABLED`; 401, 403 | `SmsAuthenticationError` |
| `INVALID_RECIPIENT`                                                                                                                                | `SmsInvalidNumberError`  |
| `EMPTY_MESSAGE`, `TOO_MANY_RECIPIENTS`, `MISSING_REQUIRED_FIELDS`, `INVALID_SCHEDULE`; another 4xx                                                 | `SmsRejectedError`       |
| `INSUFFICIENT_CREDIT`, `THROTTLED` (the same text to the same number a moment ago); 429                                                            | `SmsQuotaError`          |
| 502, 503; ClickSend not reached                                                                                                                    | `SmsUnavailableError`    |
| 408, 504; the client's or the call's time limit                                                                                                    | `SmsTimeoutError`        |
| `INTERNAL_ERROR`, `SOMETHING_IS_WRONG`; another 5xx                                                                                                | `SmsProviderError`       |

Relied on: [Send SMS](https://developers.clicksend.com/docs/messaging/sms/other/send-sms) and
[its OpenAPI document](https://developers.clicksend.com/docs/_spec/messaging/sms.json?download)
(the message fields, `schedule` in Unix seconds, the envelope and `data.messages[]` with `status`,
`message_id`, `message_parts`; "up to 1000 messages" per call in its Perl sample), and
[the API overview](https://developers.clicksend.com/docs) (Basic of the API username and key, the
HTTP status codes and the application status codes), read 2026-11-21.

## Tests

`smsSuite` and the driver's own checks run against a fake of the Send SMS endpoint on a local
HTTP server (`vitestKit.useHttpServer` of `@leyyo/test`) through `@leyyo/http-fetch`; no test
reaches the network.

`test/live.test.ts` sends one real SMS when these are set, and is skipped otherwise; it prints no
value:

```sh
SMS_CLICKSEND_USERNAME=<API username> \
SMS_CLICKSEND_API_KEY=<API key> \
SMS_CLICKSEND_TEST_TO=<the recipient, E.164> \
npx vitest run test/live.test.ts
```

`SMS_CLICKSEND_FROM` gives a sender; without it ClickSend picks its default one.
