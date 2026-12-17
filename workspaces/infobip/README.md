<!-- prettier-ignore-start -->
<!-- banner:start -->
```text
 ░███████ ░█████████████  ░███████
░██       ░██   ░██   ░██░██
 ░███████ ░██   ░██   ░██ ░███████
       ░██░██   ░██   ░██       ░██
 ░███████ ░██   ░██   ░██ ░███████

░██             ░████         ░██       ░██
               ░██            ░██
░██░████████░████████░███████ ░████████ ░██░████████
░██░██    ░██  ░██  ░██    ░██░██    ░██░██░██    ░██
░██░██    ░██  ░██  ░██    ░██░██    ░██░██░██    ░██
░██░██    ░██  ░██  ░██    ░██░███   ░██░██░███   ░██
░██░██    ░██  ░██   ░███████ ░██░█████ ░██░██░█████
                                           ░██
                                           ░██
```
<!-- banner:end -->
<!-- prettier-ignore-end -->

🟩 leyyo
🟩 sms
🟩 infobip
🟩 http
🟩 experimental

🟦 typescript

🟥 x-be-component
🟥 x-mr-child

Stability: experimental, no stability promise yet.

# @leyyo/sms-infobip

The [Infobip](https://www.infobip.com) driver of the Leyyo SMS senders: `POST /sms/3/messages` of
its SMS API through `HttpClient` of `@leyyo/http`, without Infobip's SDK. It extends `SmsBase` of
`@leyyo/sms`, so it has the same `send`, setup, health check, metrics and errors as every SMS
driver. The application attaches an http-client provider (`@leyyo/http-fetch`,
`@leyyo/http-axios`).

```ts
import { FetchProvider } from '@leyyo/http-fetch';
import { SMS_INFOBIP_CONFIG, SmsInfobip } from '@leyyo/sms-infobip';

FetchProvider.create().client({ timeoutMs: 30_000 }).attach();
SmsInfobip.configure(SMS_INFOBIP_CONFIG); // `main`, SMS_INFOBIP_*
```

| Option           | `SMS_INFOBIP_*`    | Default            | What it is                                                                                                   |
| ---------------- | ------------------ | ------------------ | ------------------------------------------------------------------------------------------------------------ |
| `baseUrl`        | `BASE_URL`         | required           | the base URL of the account (`https://xxxxx.api.infobip.com`)                                                |
| `insecure`       | `INSECURE_REASON`  | none               | `{ reason }`: the exception from the transport policy of `@leyyo/core` for an `http://` baseUrl off loopback |
| `apiKey`         | `API_KEY`          | this or `username` | an API key of the account, sent as `Authorization: App <key>`                                                |
| `username`       | `USERNAME`         | this or `apiKey`   | the username of an Infobip user, the user of Basic                                                           |
| `password`       | `PASSWORD`         | with `username`    | the password of the user                                                                                     |
| `shouldUseToken` | `SHOULD_USE_TOKEN` | no                 | trade the user for an OAuth 2.0 token sent as `Bearer` instead of Basic on every request                     |
| `notifyUrl`      | `NOTIFY_URL`       | the subscription's | `webhooks.delivery.url`: where Infobip posts delivery reports                                                |
| `entityId`       | `ENTITY_ID`        | none               | `options.platform.entityId` (CPaaS X)                                                                        |
| `applicationId`  | `APPLICATION_ID`   | none               | `options.platform.applicationId` (CPaaS X)                                                                   |
| `from`           | `FROM`             | none               | the sender of the messages that give none                                                                    |
| `callTimeoutMs`  | `CALL_TIMEOUT_MS`  | 1 minute           | one send; also the client's limit; `0` for none                                                              |
| `eager`          | `EAGER`            | off                | open the connection at start, not on its first send; `SMS_EAGER` wins over it                                |

Since 2026-12-02 (common-1660) an `http://` `baseUrl` off loopback is refused when the connection is attached, or at start for a config (`leyyo.core.transport.refused`), not on its first call; `insecure: { reason }` (`SMS_INFOBIP_INSECURE_REASON`) or the trusted network of the deployment (`TRANSPORT_TRUSTED_HOSTS`) lets it through; loopback needs neither.

`baseUrl`, `apiKey`, `username`, `password` and `shouldUseToken` are sealed. Every account has its own base URL, so
there is no default: without it the connect stops (`leyyo.sms.infobip.missing-base-url`), as it
does without an API key or a username and password (`leyyo.sms.infobip.missing-credentials`) and
with both (`leyyo.sms.infobip.two-credentials`). The client sends no
correlation id and no baggage. `connectTimeoutMs` is not used: opening makes no call.

## Authentication

Infobip takes four schemes: an API key (`Authorization: App <key>`), Basic, an IBSSO session token
(`Authorization: IBSSO <token>`) and an OAuth 2.0 token (`Bearer`). The driver sends an **API
key** through the client's `signer` (`apiKey`; give it a key with the SMS scope only) or **Basic**
of an Infobip user (`username`, `password`; a user that may only send SMS). With
`shouldUseToken` the user is traded for an **OAuth 2.0 token** (`POST /auth/1/oauth2/token`, the
username and password as `client_id` and `client_secret` in the form body: `oidcClientCredentials`
of `@leyyo/http` with `clientAuth: 'post'`), sent as `Bearer` and kept until it expires, so the
password leaves the service once per token. An API key wins over it.

## How it sends

- **Connect** makes no call, and `ping` only checks that the connection is open.
- **One message** carries every recipient as a destination: one call per send.
- **Request**: `messages[0]` with `sender` (the message's or the connection's sender, `+` removed
  from a number; without one, the account's default), `destinations[].to` (the numbers without
  `+`), `content.text`, `options.validityPeriod` (`validityMs` in `SECONDS`, rounded up),
  `options.platform` (`entityId`, `applicationId`), `webhooks.delivery.url` (`notifyUrl`) and
  `webhooks.callbackData` (the `reference`, up to 4,000 characters); and the request's
  `options.schedule.sendAt` (`yyyy-MM-dd'T'HH:mm:ss.SSS+0000`) and
  `options.includeSmsCountInResponse: true`.
- **Refused before the call** (`SmsInvalidError` with the `field`):

  | What                                                             | `field`    |
  | ---------------------------------------------------------------- | ---------- |
  | a `template`: the SMS API sends a text                           | `template` |
  | a text over 25 parts (`REJECTED_MESSAGE_TOO_LONG`)               | `text`     |
  | a `validityMs` above 48 hours (Infobip would cut it to 48 hours) | `validity` |
  | a `sendAt` more than 180 days ahead                              | `send-at`  |

- **Dropped**: `tags`.
- **Answer**: `bulkId` is the message's `messageId` (`batchId`); each of `messages[]`, found by its
  `destination`, gives its recipient's `messageId` and `details.messageCount` (`segments`, an
  estimate). A status of the groups `REJECTED` or `UNDELIVERABLE` is a refused result with the
  status's `name` as `reason`. When every recipient is rejected, the send fails with the class of
  the first status (below), else `SmsRejectedError`.
- No retries (`docs/design.md`).

## Delivery reports

`report` reads the v3 delivery reports (`{ results: [...] }`), checked by the secret of their
address: give Infobip the callback address with `?secret=<reportSecret>`
(`SMS_INFOBIP_REPORT_SECRET`), since Infobip signs no report. `status.groupName` `ACCEPTED` is
`queued`, `PENDING` `sent`, `UNDELIVERABLE` `failed`; `error.name` (not `OK`) is the reason and
`doneAt` the time.

## Errors

The `name` of a message's status, or the `messageId` of an older error answer
(`requestError.serviceException`), first, then the status (`classOfStatus` of the base). The
errors of the SMS API v3 (`{ errorCode: 'E400', description, violations }`) carry nothing beyond
their status.

| Infobip code                                                                                                                                                                                    | Error                    |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------ |
| `REJECTED_SOURCE`, `REJECTED_SENDER` (a sender not registered or blocklisted), `REJECTED_ROUTE_NOT_AVAILABLE`, `REJECTED_DESTINATION_NOT_REGISTERED` (a test account), `UNAUTHORIZED`; 401, 403 | `SmsAuthenticationError` |
| `REJECTED_NETWORK`, `REJECTED_PREFIX_MISSING`, `REJECTED_DESTINATION`, `MISSING_TO`                                                                                                             | `SmsInvalidNumberError`  |
| `REJECTED_DND`, `REJECTED_DESTINATION_BLOCKLISTED`, `SIGNALS_BLOCKED`, `REJECTED_MESSAGE_TOO_LONG`, `REJECTED_DUPLICATE_MESSAGE_ID`, `REJECTED_INVALID_UDH`; another 4xx                        | `SmsRejectedError`       |
| `REJECTED_NOT_ENOUGH_CREDITS`, `REJECTED_PREPAID_PACKAGE_EXPIRED`, `REJECTED_FLOODING_FILTER`, `TOO_MANY_REQUESTS`; 429                                                                         | `SmsQuotaError`          |
| 502, 503; Infobip not reached                                                                                                                                                                   | `SmsUnavailableError`    |
| 408, 504; the client's or the call's time limit                                                                                                                                                 | `SmsTimeoutError`        |
| `REJECTED_SYSTEM_ERROR`; another 5xx; an answer without `messages`                                                                                                                              | `SmsProviderError`       |

Relied on: [the SMS OpenAPI document](https://api.infobip.com/platform/1/openapi/sms) (version
3.270.0: `POST /sms/3/messages`, its request and answer, `validityPeriod` up to 48 hours with
`SECONDS`, `MINUTES` or `HOURS`, `sendAt` up to 180 days ahead, `callbackData` up to 4,000,
`includeSmsCountInResponse`, the `ApiError` answers, the `APIKeyHeader`, `Basic`, `IBSSOTokenHeader`
and `OAuth2` schemes), [Send SMS messages](https://www.infobip.com/docs/api/channels/sms/outbound-sms/send-message/send-sms-messages),
[response status and error codes](https://www.infobip.com/docs/essentials/api-essentials/response-status-and-error-codes)
and [the base URL](https://infobip.com/docs/essentials/api-essentials/base-url), read 2026-11-21.

## Tests

`smsSuite` and the driver's own checks run against a fake of the SMS API on a local HTTP server
(`vitestKit.useHttpServer` of `@leyyo/test`) through `@leyyo/http-fetch`; no test reaches the
network.

`test/live.test.ts` sends one real SMS when these are set, and is skipped otherwise; it prints no
value:

```sh
SMS_INFOBIP_BASE_URL=<https://xxxxx.api.infobip.com> \
SMS_INFOBIP_API_KEY=<an API key> \
SMS_INFOBIP_TEST_TO=<the recipient, E.164> \
npx vitest run test/live.test.ts
```

`SMS_INFOBIP_USERNAME` and `SMS_INFOBIP_PASSWORD` stand in for the API key with Basic.
`SMS_INFOBIP_FROM` gives a sender; without it Infobip uses the account's default.
