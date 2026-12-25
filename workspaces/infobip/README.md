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
🟩 verification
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

**Behaviour change (2026-12-25):** an OAuth 2.0 token that fails, or outlasts `callTimeoutMs`, leaves the
recipients `unsent`, no longer `unknown`: no message left yet (sms-t1128).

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

## Verification

`SmsVerifyInfobip` (the `@leyyo/sms-infobip/verify` entry) is the Infobip driver of the
verification connections of `@leyyo/sms/verify`: Infobip 2FA makes the one-time code (the PIN),
sends it, keeps it and checks it; the application never sees it. It calls the **2FA API**
(`POST /2fa/2/pin`, `/2fa/2/pin/voice`, `/2fa/2/pin/email`, `POST /2fa/2/pin/{pinId}/verify`)
through `HttpClient` of `@leyyo/http`, without the SDK. It extends `SmsVerifyBase`, so it has the
same `sendCode`, `checkCode`, setup, health check, metrics and errors as every verification
driver; `SmsVerifyHost` (it joins the application when `@leyyo/sms/verify` is imported) reads its
config at start and opens it on its first call.

The **2FA application** (how long a PIN lives, how many tries it takes, the limits) and its
**message templates** (the text with the `{{pin}}` placeholder, the length and kind of the PIN,
the sender, the language of a call) are made beforehand in Infobip's portal or with its API; the
connection takes their ids. The driver creates neither.

```ts
import { FetchProvider } from '@leyyo/http-fetch';
import { smsVerifies } from '@leyyo/sms/verify';
import { SMS_VERIFY_INFOBIP_CONFIG, SmsVerifyInfobip } from '@leyyo/sms-infobip/verify';

FetchProvider.create().client({ timeoutMs: 30_000 }).attach();
SmsVerifyInfobip.configure(SMS_VERIFY_INFOBIP_CONFIG).attach(); // `main`, SMS_VERIFY_INFOBIP_*

const verify = smsVerifies.get(); // or `@InjectSmsVerify() accessor verify!: SmsVerifyBase`
const { verificationId } = await verify.sendCode({ to: '+44 7700 900123' }); // or channel: 'voice'
const { isApproved, status } = await verify.checkCode({ verificationId, code: '1598' });
```

| Option           | `SMS_VERIFY_INFOBIP_*` | Default            | What it is                                                                                                   |
| ---------------- | ---------------------- | ------------------ | ------------------------------------------------------------------------------------------------------------ |
| `baseUrl`        | `BASE_URL`             | required           | the base URL of the account (`https://xxxxx.api.infobip.com`)                                                |
| `apiKey`         | `API_KEY`              | this or `username` | an API key of the account (the `2fa:pin:send` scope), sent as `Authorization: App <key>`                     |
| `username`       | `USERNAME`             | this or `apiKey`   | the username of an Infobip user, the user of Basic                                                           |
| `password`       | `PASSWORD`             | with `username`    | the password of the user                                                                                     |
| `applicationId`  | `APPLICATION_ID`       | required           | `applicationId`: the 2FA application                                                                         |
| `messageId`      | `MESSAGE_ID`           | required           | `messageId`: the message template of an SMS code                                                             |
| `voiceMessageId` | `VOICE_MESSAGE_ID`     | `messageId`        | the message template a voice code is read from                                                               |
| `emailMessageId` | `EMAIL_MESSAGE_ID`     | no `email` channel | the e-mail message template; with it the connection offers `email`                                           |
| `from`           | `FROM`                 | the template's     | `from` of an SMS code: the sender id, over the template's `senderId`                                         |
| `emailFrom`      | `EMAIL_FROM`           | the template's     | `from` of an e-mail code                                                                                     |
| `shouldLookUp`   | `SHOULD_LOOK_UP`       | Infobip's (`true`) | `ncNeeded` of an SMS code: look the number up (Number Lookup) before sending                                 |
| `insecure`       | `INSECURE_REASON`      | none               | `{ reason }`: the exception from the transport policy of `@leyyo/core` for an `http://` baseUrl off loopback |
| `callTimeoutMs`  | `CALL_TIMEOUT_MS`      | 1 minute           | one call; also the client's limit; `0` for none                                                              |
| `eager`          | `EAGER`                | off                | open the connection at start, not on its first call; `SMS_VERIFY_EAGER` wins over it                         |

`baseUrl`, `apiKey`, `username`, `password` and `applicationId` are sealed. A connection named
other than `main` reads `SMS_VERIFY_INFOBIP_<NAME>_*`; a second language or text is a second
connection with its own `messageId`. The connect stops without the base URL
(`leyyo.sms.infobip.verify-missing-base-url`), without an API key or a username and password
(`verify-missing-credentials`), with both (`verify-two-credentials`) and without the application
or the template (`verify-missing-template`). An `http://` `baseUrl` off loopback is refused when
the connection is attached (`leyyo.core.transport.refused`) unless it has `insecure: { reason }`.

### How it verifies

- **Connect** makes no call, and `ping` only checks that the connection is open.
- **`sendCode`** posts `{ applicationId, messageId, to }` to the path of the channel: `sms`
  `/2fa/2/pin` (with `from`, and `?ncNeeded=` when `shouldLookUp` is given), `voice`
  `/2fa/2/pin/voice` (the voice template, else the SMS one; no `from`), `email`
  `/2fa/2/pin/email` (the e-mail template, `to` an e-mail address, `from` when `emailFrom` is
  given). Numbers go without `+`. The answer's `pinId` is the `verificationId`. An SMS answer with
  `smsStatus: MESSAGE_NOT_SENT` is `SmsVerifyRejectedError` (the reason
  `NC_DESTINATION_NOT_REACHABLE` when the lookup says so, else `MESSAGE_NOT_SENT`).
- **Refused before the call** (`SmsVerifyInvalidError`): a `locale` (`field: 'locale'`), since the
  language is the template's; the `email` channel without `emailMessageId` (`field: 'channel'`).
- **`checkCode`** posts `{ pin }` to `/2fa/2/pin/{pinId}/verify`; Infobip answers `200` for a
  wrong PIN too:

  | Infobip answers                                    | `status`                 |
  | -------------------------------------------------- | ------------------------ |
  | `verified: true`                                   | `approved`               |
  | `pinError: WRONG_PIN`, `attemptsRemaining` above 0 | `pending`                |
  | `pinError: WRONG_PIN`, `attemptsRemaining: 0`      | `failed`                 |
  | `pinError: NO_MORE_PIN_ATTEMPTS`                   | `failed`                 |
  | `pinError: TTL_EXPIRED`                            | `expired`                |
  | `verified: false` with another `pinError`, or none | `failed`                 |
  | `404` (`NOT_FOUND`: no such PIN)                   | `SmsVerifyNotFoundError` |
  | an answer without `verified`                       | `SmsVerifyProviderError` |

  A wrong code never throws.

- **Channels**: `sms` and `voice`; `email` with `emailMessageId`.
- No retries: a call that failed may have sent a code.

### Errors of a verification

The `messageId` of an error answer (`requestError.serviceException`) first, then the status
(`classOfStatus` of the base); the `messageId` is the `reason` of the error.

| Infobip answers                                           | Error                          |
| --------------------------------------------------------- | ------------------------------ |
| `UNAUTHORIZED`, `FORBIDDEN`; 401, 403                     | `SmsVerifyAuthenticationError` |
| `TOO_MANY_REQUESTS`; 429                                  | `SmsVerifyQuotaError`          |
| `BAD_REQUEST`; `MESSAGE_NOT_SENT`; another 4xx            | `SmsVerifyRejectedError`       |
| `NOT_FOUND`; 404                                          | `SmsVerifyNotFoundError`       |
| 502, 503; Infobip not reached                             | `SmsVerifyUnavailableError`    |
| 408, 504; the client's or the call's time limit           | `SmsVerifyTimeoutError`        |
| `GENERAL_ERROR`; another 5xx; an answer without a `pinId` | `SmsVerifyProviderError`       |

### Not built

- Creating and changing the 2FA application and its message templates
  (`/2fa/2/applications...`).
- `placeholders` (and `landingPagePlaceholders`) of a PIN request, `trackDelivery`, resending a
  PIN (`/2fa/2/pin/{pinId}/resend...`) and the verification status of a number
  (`GET /2fa/2/applications/{appId}/verifications`).
- The OAuth 2.0 token (`shouldUseToken` of the SMS driver) and the IBSSO scheme.
- `callStatus` of a voice answer and `emailStatus` of an e-mail answer are not read: the 2FA
  document names one value of each (`PENDING_ACCEPTED`) and no value that means "not sent".

Relied on, read 2026-12-19:
[the 2FA OpenAPI document](https://api.infobip.com/platform/1/openapi/2fa) (version 3.291.1: the
three send paths with `StartAuthenticationRequest` and `StartEmailAuthenticationRequest`, `ncNeeded`,
`smsStatus` and `ncStatus`, `VerifyPinResponse` with `verified`, `attemptsRemaining` and the
`pinError` values `TTL_EXPIRED`, `WRONG_PIN`, `NO_MORE_PIN_ATTEMPTS`, the `ApiException` answers
400, 401, 403, 404, 429 and 500, the `APIKeyHeader` and `Basic` schemes, the `2fa:pin:send`
scope), [Using the 2FA API](https://www.infobip.com/docs/2fa-service/using-2fa-api) (the
application, the template, the same flow for voice and e-mail) and
[response status and error codes](https://www.infobip.com/docs/essentials/api-essentials/response-status-and-error-codes)
(no 2FA codes of its own).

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

The verification driver runs `smsVerifySuite` of `@leyyo/sms-testing` and its own checks
(`test/verify-suite.test.ts`, `test/verify.test.ts`) against a fake of the 2FA API on a local HTTP
server (`test/fake-verify-api.ts`); it has no live test yet.
