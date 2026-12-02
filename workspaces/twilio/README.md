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

## Tests

`smsSuite` and the driver's own checks run against a fake of the Messages API on a local HTTP
server (`vitestKit.useHttpServer` of `@leyyo/test`) through `@leyyo/http-fetch`; no test reaches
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
