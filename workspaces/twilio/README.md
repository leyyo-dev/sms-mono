<!-- prettier-ignore-start -->
<!-- banner:start -->
```text
                                     ░██                    ░██░██░██
                                     ░██                       ░██
 ░███████ ░█████████████  ░███████░████████░██    ░██    ░██░██░██░██ ░███████
░██       ░██   ░██   ░██░██░██████  ░██   ░██    ░██    ░██░██░██░██░██    ░██
 ░███████ ░██   ░██   ░██ ░███████   ░██    ░██  ░████  ░██ ░██░██░██░██    ░██
       ░██░██   ░██   ░██       ░██  ░██     ░██░██ ░██░██  ░██░██░██░██    ░██
 ░███████ ░██   ░██   ░██ ░███████    ░████   ░███   ░███   ░██░██░██ ░███████
```
<!-- banner:end -->
<!-- prettier-ignore-end -->

🟩 leyyo
🟩 sms
🟩 verification
🟩 twilio
🟩 http
🟩 experimental

🟦 typescript

🟥 x-be-component
🟥 x-mr-child

Stability: experimental, no stability promise yet.

# @leyyo/sms-twilio

The [Twilio](https://www.twilio.com) driver of the Leyyo SMS senders: `POST
/2010-04-01/Accounts/{AccountSid}/Messages.json` of its Messages API through `HttpClient` of
`@leyyo/http`, without Twilio's SDK. It extends `SmsBase` of `@leyyo/sms`, so it has the same
`send`, setup, health check, metrics and errors as every SMS driver. The application attaches an
http-client provider (`@leyyo/http-fetch`, `@leyyo/http-axios`).

```ts
import { FetchProvider } from '@leyyo/http-fetch';
import { SMS_TWILIO_CONFIG, SmsTwilio } from '@leyyo/sms-twilio';

FetchProvider.create().client({ timeoutMs: 30_000 }).attach();
SmsTwilio.configure(SMS_TWILIO_CONFIG); // `main`, SMS_TWILIO_*
```

| Option                | `SMS_TWILIO_*`          | Default                  | What it is                                                                                                   |
| --------------------- | ----------------------- | ------------------------ | ------------------------------------------------------------------------------------------------------------ |
| `accountSid`          | `ACCOUNT_SID`           | required                 | the Account SID (`AC...`), a part of every address                                                           |
| `authToken`           | `AUTH_TOKEN`            | none                     | the Auth Token, the password of Basic with the account                                                       |
| `apiKeySid`           | `API_KEY_SID`           | none                     | an API key (`SK...`), the user of Basic instead of the account                                               |
| `apiKeySecret`        | `API_KEY_SECRET`        | none                     | the secret of the API key                                                                                    |
| `messagingServiceSid` | `MESSAGING_SERVICE_SID` | none                     | the Messaging Service (`MG...`); needed for `sendAt`                                                         |
| `statusCallback`      | `STATUS_CALLBACK`       | none                     | where Twilio posts the status of every message                                                               |
| `smartEncoded`        | `SMART_ENCODED`         | Twilio's (off)           | Twilio replaces Unicode look-alikes with GSM-7 characters                                                    |
| `baseUrl`             | `BASE_URL`              | `https://api.twilio.com` | the address of the API (a proxy, a test)                                                                     |
| `insecure`            | `INSECURE_REASON`       | none                     | `{ reason }`: the exception from the transport policy of `@leyyo/core` for an `http://` baseUrl off loopback |
| `from`                | `FROM`                  | none                     | the sender of the messages that give none                                                                    |
| `callTimeoutMs`       | `CALL_TIMEOUT_MS`       | 1 minute                 | one send; also the client's limit; `0` for none                                                              |
| `eager`               | `EAGER`                 | off                      | open the connection at start, not on its first send; `SMS_EAGER` wins over it                                |

Since 2026-12-02 (common-1660) an `http://` `baseUrl` off loopback is refused when the connection is attached, or at start for a config (`leyyo.core.transport.refused`), not on its first call; `insecure: { reason }` (`SMS_TWILIO_INSECURE_REASON`) or the trusted network of the deployment (`TRANSPORT_TRUSTED_HOSTS`) lets it through; loopback needs neither.

`accountSid`, `authToken`, `apiKeySid`, `apiKeySecret`, `messagingServiceSid` and `baseUrl` are
sealed. Either `authToken` or `apiKeySid` with `apiKeySecret` is required
(`leyyo.sms.twilio.missing-credentials`); an `accountSid` that is not `AC` and 32 hex digits stops
the connect (`leyyo.sms.twilio.invalid-account`). The client sends no correlation id and no
baggage. `connectTimeoutMs` is not used: opening makes no call.

## How it sends

- **Connect** makes no call: a restricted API key may only send, so a wrong key shows at the
  first send, and `ping` only checks that the connection is open.
- **One recipient per call**: Twilio's `To` is one number, so a message to several goes as several
  calls, four at a time (`deliverEach` of the base). A number Twilio refuses (an invalid or
  unreachable number, a recipient who sent STOP) is a refused result with its error class as
  `reason`; any other error (a wrong key, a rate limit) stops the send; when every number is
  refused the first error is thrown.
- **Form**: `To`, `From` (the message's or the connection's sender), `MessagingServiceSid` when
  configured, `Body`, `ValidityPeriod` (`validityMs` in seconds, rounded up), `SendAt` with
  `ScheduleType=fixed`, `StatusCallback`, `SmartEncoded`.
- **Refused before the call** (`SmsInvalidError` with the `field`):

  | What                                                                                       | `field`    |
  | ------------------------------------------------------------------------------------------ | ---------- |
  | no sender: neither `from` nor `messagingServiceSid`                                        | `from`     |
  | a `template`: Twilio's Content templates are not mapped                                    | `template` |
  | a `validityMs` above 10 hours (`ValidityPeriod` is 1 to 36,000 seconds)                    | `validity` |
  | a `sendAt` without `messagingServiceSid`, or less than 15 minutes or more than 35 days out | `send-at`  |

- **Dropped**: `reference` and `tags` (the Messages API keeps neither).
- **Answer**: the `sid` (`SM...`) of each recipient is its `messageId`, and the first one the
  message's; `num_segments` is its `segments` (it is `"0"` until a Messaging Service picks a
  sender; then the base's count is used).
- No retries (`docs/design.md`).

## Delivery reports

`report` reads Twilio's status callbacks (`statusCallback`): `X-Twilio-Signature`, the base64
HMAC-SHA1 keyed with the Auth Token of the address Twilio called (`statusCallback` of the options,
else the address of the notification) and every field sorted by name, each name followed by its
value. It needs the Auth Token (`leyyo.sms.twilio.report-setup` without it or an address).
`MessageStatus` `queued`, `sending`, `accepted`, `scheduled` are `queued`, `sent` is `sent`,
`delivered` and `read` are `delivered`, `undelivered`, `failed` and `canceled` are `failed` with
`ErrorCode` as the reason; inbound statuses give no report.

## Errors

The `code` of Twilio's answer first, then the status (`classOfStatus` of the base):

| Twilio `code`                                                                                                                                                                             | Error                    |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------ |
| 20003 (authentication), 20005 (inactive account), 20404 (unknown account), 21212, 21606, 21659 (a sender not of the account), 21408 (region not enabled), 21608 (trial account); 401, 403 | `SmsAuthenticationError` |
| 21211 (invalid `To`), 21612 (not reachable by SMS), 21614 (not a mobile number)                                                                                                           | `SmsInvalidNumberError`  |
| 21610 (unsubscribed recipient), 21617 (body over 1,600 characters); another 4xx                                                                                                           | `SmsRejectedError`       |
| 20429 (too many requests), 21611 (too many queued messages); 429                                                                                                                          | `SmsQuotaError`          |
| 502, 503; Twilio not reached                                                                                                                                                              | `SmsUnavailableError`    |
| 408, 504; the client's or the call's time limit                                                                                                                                           | `SmsTimeoutError`        |
| another 5xx; an answer without a `sid`                                                                                                                                                    | `SmsProviderError`       |

Relied on: [the Message resource](https://www.twilio.com/docs/messaging/api/message-resource)
(`To`, `From`, `MessagingServiceSid`, `Body` up to 1,600 characters, `ValidityPeriod` 1 to 36,000
seconds, `SendAt` and `ScheduleType=fixed` for Messaging Services only, `sid`, `num_segments` as a
string), [message scheduling](https://www.twilio.com/docs/messaging/features/message-scheduling)
(15 minutes to 35 days ahead), [API authentication](https://www.twilio.com/docs/usage/requests-to-twilio)
and [the error and warning dictionary](https://www.twilio.com/docs/api/errors), read 2026-11-21.

## Verification

`SmsVerifyTwilio` (`@leyyo/sms-twilio/verify`) is the driver of [Twilio Verify](https://www.twilio.com/docs/verify/api)
for the verification area of `@leyyo/sms` (`@leyyo/sms/verify`): Twilio makes the one-time code,
sends it, keeps it and checks it; the application never sees it. It calls the Verify API v2
(`https://verify.twilio.com/v2`) through `HttpClient` of `@leyyo/http`, without the SDK, and is a
connection of its own (the pool `smsVerifies`), beside the SMS connection: it needs a Verify
Service, not a sender.

```ts
import { FetchProvider } from '@leyyo/http-fetch';
import { SMS_VERIFY_TWILIO_CONFIG, SmsVerifyTwilio } from '@leyyo/sms-twilio/verify';

FetchProvider.create().client({ timeoutMs: 30_000 }).attach();
const verify = SmsVerifyTwilio.configure(SMS_VERIFY_TWILIO_CONFIG).attach(); // `main`, SMS_VERIFY_TWILIO_*

const { verificationId } = await verify.sendCode({ to: '+44 7700 900123', locale: 'en-GB' });
// Later, with what the user typed:
const { isApproved, status } = await verify.checkCode({ verificationId, code: '123456' });
```

| Option          | `SMS_VERIFY_TWILIO_*` | Default                     | What it is                                                                                                   |
| --------------- | --------------------- | --------------------------- | ------------------------------------------------------------------------------------------------------------ |
| `serviceSid`    | `SERVICE_SID`         | required                    | the Verify Service (`VA...`), a part of every address                                                        |
| `apiKeySid`     | `API_KEY_SID`         | none                        | an API key (`SK...`), the user of Basic (Twilio's advice for production)                                     |
| `apiKeySecret`  | `API_KEY_SECRET`      | none                        | the secret of the API key                                                                                    |
| `accountSid`    | `ACCOUNT_SID`         | none                        | the Account SID (`AC...`), the user of Basic without an API key                                              |
| `authToken`     | `AUTH_TOKEN`          | none                        | the Auth Token, the password with the account                                                                |
| `baseUrl`       | `BASE_URL`            | `https://verify.twilio.com` | the address of the API (a proxy, a test)                                                                     |
| `insecure`      | `INSECURE_REASON`     | none                        | `{ reason }`: the exception from the transport policy of `@leyyo/core` for an `http://` baseUrl off loopback |
| `callTimeoutMs` | `CALL_TIMEOUT_MS`     | 1 minute                    | one call; also the client's limit; `0` for none                                                              |
| `eager`         | `EAGER`               | off                         | open the connection at start, not on its first call; `SMS_VERIFY_EAGER` wins over it                         |

Every option but `callTimeoutMs`, `eager` and `insecure` is sealed. Either `apiKeySid` with
`apiKeySecret`, or `accountSid` with `authToken`, is required
(`leyyo.sms.twilio.verify-missing-credentials`); a `serviceSid` that is not `VA` and 32 hex digits
stops the connect (`leyyo.sms.twilio.verify-invalid-service`). The length of the code, its
lifetime and its texts are settings of the Verify Service at Twilio, not options of a call. The
client sends no correlation id and no baggage, and never retries (a retry would send a second code
or use up a check).

- **Channels**: `sms`, `voice` (Twilio's `call`; it takes no `voice`) and `email` (the Service
  needs an e-mail integration at Twilio). Twilio's `whatsapp`, `sna` and `auto` are not channels
  of the area.
- **`sendCode`**: `POST /v2/Services/{ServiceSid}/Verifications` with the form `To` (E.164, or the
  address), `Channel` and, when given, `Locale` (it overrides Twilio's choice by the country of the
  number). The `sid` of the answer (`VE...`) is the `verificationId`; no number and no code is in
  it.
- **`checkCode`**: `POST /v2/Services/{ServiceSid}/VerificationCheck` with `VerificationSid` and
  `Code`. The `status` of the answer:

  | Twilio                                       | `status`                 |
  | -------------------------------------------- | ------------------------ |
  | `approved`                                   | `approved`               |
  | `pending` (a wrong code)                     | `pending`                |
  | `expired`                                    | `expired`                |
  | `canceled`, `max_attempts_reached`, `failed` | `failed`                 |
  | the error 60202 (a check after the fifth)    | `failed`                 |
  | `deleted`; 404 (20404)                       | `SmsVerifyNotFoundError` |
  | anything else, no `status`                   | `SmsVerifyProviderError` |

  Twilio deletes a verification once it is approved, expired (after 10 minutes) or out of checks,
  so a check after that is `SmsVerifyNotFoundError`, not `expired`: the application starts a new
  one. An id that is no Verification SID is `SmsVerifyNotFoundError` without a call.

- **`ping`** reads the Service (`GET /v2/Services/{ServiceSid}`), which proves the key and the
  Service; an API key restricted to verifications needs the right to read it. Connect makes no
  call.
- **Errors**, the `code` of Twilio's answer first (it is the `reason` of the error), then the
  status (`classOfStatus` of the base):

  | Twilio `code`                                                                                                                                                | Error                          |
  | ------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------ |
  | 20003 (authentication), 20005 (inactive account); 401, 403; a 404 of `sendCode` (the Service of the address is unknown)                                      | `SmsVerifyAuthenticationError` |
  | 20429 (too many requests), 60203 (the code was sent 5 times), 60212 (too many requests for the number), 60245 (messaging limits), 60202 outside a check; 429 | `SmsVerifyQuotaError`          |
  | 60204 (a feature the Service lacks), 60205 (SMS to a landline), 60238 (blocked by Twilio), 60410 (Fraud Guard), 60413 (device risk); another 4xx (60200)     | `SmsVerifyRejectedError`       |
  | 404 of a check                                                                                                                                               | `SmsVerifyNotFoundError`       |
  | 502, 503; Twilio not reached                                                                                                                                 | `SmsVerifyUnavailableError`    |
  | 408, 504; the client's or the call's time limit                                                                                                              | `SmsVerifyTimeoutError`        |
  | another 5xx; an answer without a `sid` or a known `status`                                                                                                   | `SmsVerifyProviderError`       |

- **Not built**: the other parameters of a verification (`CustomCode`, `CustomFriendlyName`,
  `TemplateSid`, `Templates`, `SendDigits`, `AppHash`, `RateLimits`, `ChannelConfiguration`, the
  PSD2 `Amount` and `Payee`, `DeviceIp`, `RiskCheck`, `Tags`), the check by `To` instead of the
  SID, fetching and updating a verification (canceling one), the Service's own settings
  (`CodeLength`), the channels `whatsapp`, `sna` and `auto`, Twilio's bearer access tokens, and
  the Verify events (webhooks). `verify.native` is the `HttpClient` for them.

Relied on: [the Verify API](https://www.twilio.com/docs/verify/api) (the base URL, Basic of an API
key, a wrong code is `pending`), [Verifications](https://www.twilio.com/docs/verify/api/verification)
(`To`, `Channel` with `call` for voice, `Locale`, the statuses),
[Verification Check](https://www.twilio.com/docs/verify/api/verification-check) (`VerificationSid`
or `To`, `Code`, the 404 once a verification is approved, expired after 10 minutes or out of
checks), the errors [20404](https://www.twilio.com/docs/api/errors/20404),
[60200](https://www.twilio.com/docs/api/errors/60200),
[60202](https://www.twilio.com/docs/api/errors/60202),
[60203](https://www.twilio.com/docs/api/errors/60203),
[60212](https://www.twilio.com/docs/api/errors/60212) and the rest of
[the error dictionary](https://www.twilio.com/docs/api/errors), and Twilio's OpenAPI file
[`twilio_verify_v2.json`](https://github.com/twilio/twilio-oai/blob/main/spec/json/twilio_verify_v2.json)
(the paths, the forms, `GET /v2/Services/{Sid}`, the security schemes), read 2026-12-19.

## Tests

`smsSuite`, `smsVerifySuite` and the drivers' own checks run against fakes of the Messages API and
of the Verify API on a local HTTP server (`vitestKit.useHttpServer` of `@leyyo/test`) through `@leyyo/http-fetch`; no test reaches
the network.

`test/live.test.ts` sends one real SMS when these are set, and is skipped otherwise; it prints no
value:

```sh
SMS_TWILIO_ACCOUNT_SID=<Account SID> \
SMS_TWILIO_AUTH_TOKEN=<Auth Token> \
SMS_TWILIO_FROM=<a Twilio number or sender id of the account> \
SMS_TWILIO_TEST_TO=<the recipient, E.164> \
npx vitest run test/live.test.ts
```

`SMS_TWILIO_API_KEY_SID` with `SMS_TWILIO_API_KEY_SECRET` may stand for the Auth Token,
`SMS_TWILIO_MESSAGING_SERVICE_SID` for the sender.
