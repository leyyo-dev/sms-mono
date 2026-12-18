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
░██    ░██    ░██ ░███████ ░████████  ░███████ ░█████████████  ░███████
░██    ░██    ░██░██    ░██░██    ░██░██       ░██   ░██   ░██░██
 ░██  ░████  ░██ ░█████████░██    ░██ ░███████ ░██   ░██   ░██ ░███████
  ░██░██ ░██░██  ░██       ░███   ░██       ░██░██   ░██   ░██       ░██
   ░███   ░███    ░███████ ░██░█████  ░███████ ░██   ░██   ░██ ░███████
```
<!-- banner:end -->
<!-- prettier-ignore-end -->

🟩 leyyo
🟩 sms
🟩 websms
🟩 austria
🟩 link-mobility
🟩 http
🟩 experimental

🟦 typescript

🟥 x-be-component
🟥 x-mr-child

Stability: experimental, no stability promise yet.

# @leyyo/sms-websms

The [websms](https://www.websms.com) driver of the Leyyo SMS senders (websms is now part of LINK
Mobility Austria): `POST /rest/smsmessaging/text` of its REST API through `HttpClient` of
`@leyyo/http`, without the SDK, authenticated with an access token (`Bearer`) or Basic of a websms
user. It extends `SmsBase` of `@leyyo/sms`, so it has the same `send`, setup, health check,
metrics and errors as every SMS driver. The application attaches an http-client provider
(`@leyyo/http-fetch`, `@leyyo/http-axios`).

```ts
import { FetchProvider } from '@leyyo/http-fetch';
import { SMS_WEBSMS_CONFIG, SmsWebsms } from '@leyyo/sms-websms';

FetchProvider.create().client({ timeoutMs: 30_000 }).attach();
SmsWebsms.configure(SMS_WEBSMS_CONFIG); // `main`, SMS_WEBSMS_*
```

| Option            | `SMS_WEBSMS_*`     | Default                  | What it is                                                                                                   |
| ----------------- | ------------------ | ------------------------ | ------------------------------------------------------------------------------------------------------------ |
| `accessToken`     | `ACCESS_TOKEN`     | none                     | an access token made in the web interface, sent as `Bearer`; instead of `username` and `password`            |
| `username`        | `USERNAME`         | none                     | the username of a websms user (Basic); instead of `accessToken`                                              |
| `password`        | `PASSWORD`         | none                     | the password of the user                                                                                     |
| `baseUrl`         | `BASE_URL`         | `https://api.websms.com` | the address of the API: `https://api.linkmobility.eu` for an account on that platform, a proxy, a test       |
| `contentCategory` | `CONTENT_CATEGORY` | the account's default    | `informational` or `advertisement`, used by websms's blacklists                                              |
| `notifyUrl`       | `NOTIFY_URL`       | the account's address    | `notificationCallbackUrl`: where websms posts the delivery reports                                           |
| `isTest`          | `IS_TEST`          | `false`                  | `test`: websms only simulates the sending, no SMS goes out                                                   |
| `reportSecret`    | `REPORT_SECRET`    | none                     | the secret of the address of the delivery reports (`?secret=`)                                               |
| `insecure`        | `INSECURE_REASON`  | none                     | `{ reason }`: the exception from the transport policy of `@leyyo/core` for an `http://` baseUrl off loopback |
| `from`            | `FROM`             | the account's default    | the sender of the messages that give none                                                                    |
| `callTimeoutMs`   | `CALL_TIMEOUT_MS`  | 1 minute                 | one send; also the client's limit; `0` for none                                                              |
| `eager`           | `EAGER`            | off                      | open the connection at start, not on its first send; `SMS_EAGER` wins over it                                |

An `http://` `baseUrl` off loopback is refused when the connection is attached, or at start for a
config (`leyyo.core.transport.refused`), not on its first call; `insecure: { reason }`
(`SMS_WEBSMS_INSECURE_REASON`) or the trusted network of the deployment (`TRANSPORT_TRUSTED_HOSTS`)
lets it through; loopback needs neither.

`accessToken`, `username`, `password` and `baseUrl` are sealed. Neither an access token nor a
username with a password stops the connect (`leyyo.sms.websms.missing-credentials`), as do both
(`leyyo.sms.websms.two-credentials`): one request carries one `Authorization` header. The client
sends no correlation id and no baggage. `connectTimeoutMs` is not used: opening makes no call, nor
does `ping` (the API has no free call).

## How it sends

- **One request per message**: every recipient in `recipientAddressList`, at most 1,000
  (`SMS_WEBSMS_MAX_RECIPIENTS`), as E.164 digits without `+`.
- **Body**: `recipientAddressList`, `messageContent`, `senderAddress` with `senderAddressType`
  (`alphanumeric` for a sender id, `international` for a phone number without `+`, `shortcode`
  for a short code; without a sender websms uses the account's default), `clientMessageId`
  (`reference`), `validityPeriode` (`validityMs` in seconds, rounded up), `contentCategory`,
  `notificationCallbackUrl` (`notifyUrl`), `test` (`isTest`).
- **Refused before the call** (`SmsInvalidError` with the `field`):

  | What                                                                  | `field`    |
  | --------------------------------------------------------------------- | ---------- |
  | a `template`: the REST API has none                                   | `template` |
  | a `sendAt`: `POST /rest/smsmessaging/text` has no send time           | `send-at`  |
  | more than 1,000 recipients                                            | `to`       |
  | a `validityMs` under 1 minute or over 3 days (the range of the field) | `validity` |

- **Dropped**: `tags` (the API keeps none).
- **Answer**: websms answers `200` for success and failure alike, with a `statusCode`; 2000 (sent)
  and 2001 (queued) take the request, any other refuses it whole (see Errors). The `transferId` is
  the message's `messageId`; the answer has no result per recipient, so every recipient of a taken
  request is accepted.
- **Parts**: `smsCount` counts the SMS of the whole request, so it is the `segments` of a lone
  recipient only; with more recipients `segments` is the base's count.
- No retries (`docs/design.md`).

## Delivery reports

`report` reads a notification of websms (JSON, `messageType` `deliveryReport`), checked by the
secret of its address: give websms the address with `?secret=<reportSecret>`
(`SMS_WEBSMS_REPORT_SECRET`) as `notifyUrl` or in the account, since websms signs no
notification. The `messageId` is `transferId` (the id of a send); `recipientAddress` is the
recipient when it is international. `accepted` is `sent`, `delivered` `delivered`, `undelivered`
and `deleted` `failed`, `expired` `expired`, `rejected` `rejected`; a status other than `accepted`
and `delivered` is its own reason, and `deliveredOn` (else `sentOn`) the time. Another
notification (an incoming SMS) gives no report; an XML notification (a setting of the account) is
refused as no JSON.

The application answers every notification with `SMS_WEBSMS_REPORT_ANSWER`
(`{ "statusCode": 2000, "statusMessage": "ok" }`, JSON); without it websms posts the notification
again for the lifetime of the message.

## Errors

The `statusCode` of the answer (inside a `200`, or of an error answer) first, then the HTTP status
(`classOfStatus` of the base); the `statusCode` is the error's `reason`:

| websms `statusCode`                                                                                                                                                                                                                                                                                        | Error                    |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------ |
| 4001 `INVALID_CREDENTIALS`, 4003 `INVALID_SENDER`, 4014 `UNAUTHORIZED_IP`, 4021 `INVALID_ACCOUNT`, 4022 `ACCESS_DENIED`, 4035 `SMS_DISABLED`; 401, 403                                                                                                                                                     | `SmsAuthenticationError` |
| 4002 `INVALID_RECIPIENT`                                                                                                                                                                                                                                                                                   | `SmsInvalidNumberError`  |
| 4004, 4008, 4009 `INVALID_TEXT`, 4015, 4016, 4019 `PARAMETER_MISSING`, 4026 `MAX_SMS_PER_MESSAGE_EXCEEDED`, 4027, 4029 `RECIPIENTS_NOT_ALLOWED`, 4031 `RECIPIENTS_BLACKLISTED`, 4040, 4041, 4042 `RECIPIENTS_BLOCKED_BY_QUALITY_RATING`, 4043 `RECIPIENTS_BLOCKED_BY_SPAMCHECK`; another 4xxx; another 4xx | `SmsRejectedError`       |
| 4013 `MSG_LIMIT_EXCEEDED`, 4023 `THROTTLING_SPAMMING_IP`, 4025 `THROTTLING_TOO_MANY_RECIPIENTS`; 429                                                                                                                                                                                                       | `SmsQuotaError`          |
| 5003 `SERVICE_UNAVAILABLE`; 502, 503; not reached                                                                                                                                                                                                                                                          | `SmsUnavailableError`    |
| 408, 504; the client's or the call's time limit                                                                                                                                                                                                                                                            | `SmsTimeoutError`        |
| 5000 `INTERNAL_ERROR`; another code; another 5xx; an answer without a `statusCode`                                                                                                                                                                                                                         | `SmsProviderError`       |

Relied on: [the Messaging API (OpenAPI document)](https://a.storyblok.com/f/144318/x/cb127e8e4a/messaging-api.json)
behind [REST API](https://developer.linkmobility.eu/sms-api/rest-api) (version 1.0.0: the base URLs
`https://api.websms.com` and `https://api.linkmobility.eu`, Basic, `Bearer` and `access_token`
authentication, `POST /rest/smsmessaging/text` and every field of `TextSmsSendRequest`, at most
1,000 recipients, `validityPeriode` from 60 to 259,200 seconds, the `MessageSendResponse`, the
`200` for every answer and the status codes) and
[Receive SMS](https://developer.linkmobility.eu/sms-api/receive-incoming-messages) (the
notification, its `deliveryReport` fields and statuses, the answer with `statusCode` 2000), read
2026-12-18.

## Tests

`smsSuite` and the driver's own checks run against a fake of the REST API on a local HTTP server
(`vitestKit.useHttpServer` of `@leyyo/test`) through `@leyyo/http-fetch`; no test reaches the
network.

`test/live.test.ts` sends one real SMS when these are set, and is skipped otherwise; it prints no
value:

```sh
SMS_WEBSMS_ACCESS_TOKEN=<an access token> \
SMS_WEBSMS_TEST_TO=<the recipient, E.164> \
npx vitest run test/live.test.ts
```

`SMS_WEBSMS_USERNAME` and `SMS_WEBSMS_PASSWORD` instead of the token; `SMS_WEBSMS_FROM` sets the
sender, `SMS_WEBSMS_BASE_URL` the platform.
