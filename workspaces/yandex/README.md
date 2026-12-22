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
░██    ░██ ░██████  ░████████  ░████████ ░███████░██    ░██
░██    ░██      ░██ ░██    ░██░██    ░██░██    ░██░██  ░██
░██    ░██ ░███████ ░██    ░██░██    ░██░█████████ ░█████
░██   ░███░██   ░██ ░██    ░██░██   ░███░██       ░██  ░██
 ░█████░██ ░█████░██░██    ░██ ░█████░██ ░███████░██    ░██
       ░██
 ░███████
```
<!-- banner:end -->
<!-- prettier-ignore-end -->

🟩 leyyo
🟩 sms
🟩 yandex
🟩 russia
🟩 http
🟩 experimental

🟦 typescript

🟥 x-be-component
🟥 x-mr-child

Stability: experimental, no stability promise yet.

# @leyyo/sms-yandex

The [Yandex Cloud](https://yandex.cloud) driver of the Leyyo SMS senders: `Publish` of
[Cloud Notification Service](https://yandex.cloud/en/docs/notifications/) (CNS), whose HTTP API is
compatible with Amazon SNS, through `HttpClient` of `@leyyo/http`, authorized with an IAM token or
with the static access key of a service account (AWS Signature V4 by `awsSigV4Signer` of
`@leyyo/http-signers`). It extends `SmsBase` of `@leyyo/sms`, so it has the same `send`, setup,
health check, metrics and errors as every SMS driver. The application attaches an http-client
provider (`@leyyo/http-fetch`, `@leyyo/http-axios`). No SDK: neither `@aws-sdk/client-sns` nor
Yandex's own.

The service sends to **Russian numbers only**, and it left Preview in the second quarter of 2026
(General Availability, with an SLA).

```ts
import { FetchProvider } from '@leyyo/http-fetch';
import { SMS_YANDEX_CONFIG, SmsYandex } from '@leyyo/sms-yandex';

FetchProvider.create().client({ timeoutMs: 30_000 }).attach();
SmsYandex.configure(SMS_YANDEX_CONFIG); // `main`, SMS_YANDEX_*
```

| Option            | `SMS_YANDEX_*`      | Default                                 | What it is                                                                                                   |
| ----------------- | ------------------- | --------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| `accessKeyId`     | `ACCESS_KEY_ID`     | none                                    | the ID of the static access key of a service account                                                         |
| `secretAccessKey` | `SECRET_ACCESS_KEY` | none                                    | the secret key of the static access key                                                                      |
| `region`          | `REGION`            | `ru-central1`                           | the region the static access key is signed for                                                               |
| `tokenProvider`   | in code only        | none                                    | a function that gives the IAM token of every call, cached and refreshed by itself                            |
| `iamToken`        | `IAM_TOKEN`         | none                                    | a fixed IAM token; it runs out within 12 hours, so for a test or a short job                                 |
| `from`            | `FROM`              | the default channel's sender            | the sender name of the messages that give none (`AWS.SNS.SMS.SenderID`)                                      |
| `smsType`         | `SMS_TYPE`          | none (Yandex takes `Promotional`)       | `AWS.SNS.SMS.SMSType` of every message: `Promotional` or `Transactional`                                     |
| `baseUrl`         | `BASE_URL`          | `https://notifications.yandexcloud.net` | the address of the API (a proxy, a test)                                                                     |
| `insecure`        | `INSECURE_REASON`   | none                                    | `{ reason }`: the exception from the transport policy of `@leyyo/core` for an `http://` baseUrl off loopback |
| `callTimeoutMs`   | `CALL_TIMEOUT_MS`   | 1 minute                                | one call; also the client's limit; `0` for none                                                              |
| `eager`           | `EAGER`             | off                                     | open the connection at start, not on its first send; `SMS_EAGER` wins over it                                |

An `http://` `baseUrl` off loopback is refused when the connection is attached, or at start for a
config (`leyyo.core.transport.refused`); `insecure: { reason }` (`SMS_YANDEX_INSECURE_REASON`) or
the trusted network of the deployment (`TRANSPORT_TRUSTED_HOSTS`) lets it through; loopback needs
neither.

`iamToken`, `accessKeyId`, `secretAccessKey` and `baseUrl` are sealed, `iamToken` and
`secretAccessKey` secret. The client sends no correlation id and no baggage. Opening makes no
call, and `ping` makes none either: a wrong key shows on the first send.

## Credentials

A connection authorizes one way; the user or service account needs at least the `editor` role
for the folder.

- **A static access key** (`accessKeyId`, `secretAccessKey`) of a service account: every request
  is signed with AWS Signature V4 for the region `ru-central1` and the service `sns` (what the
  docs' AWS SDK clients sign for). It does not run out, so it is the way of a service.
- **An IAM token** as `Authorization: Bearer`: `tokenProvider` in code (a function called for
  every call, which caches and refreshes the token: an IAM token lives 12 hours at most), or the
  fixed `iamToken` for a test.

  ```ts
  SmsYandex.configure({ tokenProvider: () => iamTokens.current(), from: 'Velo' });
  ```

None of them stops the connect with `leyyo.sms.yandex.missing-credentials`, more than one with
`leyyo.sms.yandex.repeated-credential`, half a key with `leyyo.sms.yandex.incomplete-access-key`.

## How it sends

- **One call per recipient** (`deliverEach`, 4 at a time): `Publish` takes one `PhoneNumber`.
- **Body**: a form (`Content-Type: application/x-www-form-urlencoded; charset=utf-8`) posted to
  `/`: `Action=Publish`, `ResponseFormat=JSON`, `PhoneNumber` (E.164, with `+`), `Message` (the
  text), and the attributes as `MessageAttributes.entry.N.key` /
  `MessageAttributes.entry.N.value`, a value as `{"DataType":"String","StringValue":"..."}`.
- **The sender** is the sender's text name, as the attribute `AWS.SNS.SMS.SenderID`; without a
  `from` no attribute is sent and Yandex uses the default SMS channel of the cloud. An own sender
  name is registered through support (2 to 4 weeks); the shared sender works only in the sandbox.
- **`smsType`** goes as `AWS.SNS.SMS.SMSType`. On a channel with an individual sender Yandex
  also matches the text to the registered SMS templates of the channel to price it; a text that
  matches none counts as advertising.
- **Refused before the call** (`SmsInvalidError` with the `field`):

  | What                                                                        | `field`    |
  | --------------------------------------------------------------------------- | ---------- |
  | a `template`: Yandex's SMS templates are registered texts, not ids and data | `template` |
  | a text over 1,600 characters, 10 segments (`SMS_YANDEX_MAX_TEXT`)           | `text`     |
  | a `sendAt`: `Publish` has no send time                                      | `send-at`  |
  | a `validityMs`: `Publish` has no validity for an SMS                        | `validity` |
  | a number that does not start with `+7`: Russian numbers only                | `to`       |
  | a phone number or a short code as sender: the attribute is a sender name    | `from`     |

  `+7` is also the code of Kazakhstan (`+7 6`, `+7 7`); the docs do not say how such a number is
  told apart, so it goes to Yandex, which answers `InvalidPhoneNumberRegion`.

- **Dropped**: `reference` and `tags` (`Publish` keeps none for an SMS).
- **Answer**: `MessageId`, the `messageId` of the recipient. The reference documents only the
  status `200` of a `Publish`, not its body, so the id is read where an SNS-compatible answer may
  carry it: at the top of the JSON (as the documented answers of the other actions put their
  result next to `ResponseMetadata`), inside `PublishResult` or `PublishResponse.PublishResult`,
  or in `<MessageId>` of an XML answer. A `200` without an id is a `SmsProviderError` (the base
  needs the id of an accepted message). The parts are the count of the base.
- A channel in the **sandbox** sends only to its verified test numbers; another number is a
  refused result with the reason `SMSSandboxNumberNotVerified`.
- No retries (`docs/design.md`).

## Delivery reports

None: `report` is not supported (`leyyo.sms.report.unsupported`). Cloud Notification Service
posts no delivery report to an address; it can save its notification logs to a log group of
Cloud Logging (`message_id`, `status`: `conveyed`, `filtered`, `expired`, `client_error`,
`server_error`), which an application reads there, and the docs do not describe the entries of
an SMS.

## Errors

The extended code of the answer first (`ErrorResponse.Error.SubCode` of a JSON answer), then its
code (`Code`; `<Code>` of an XML answer), then the status (`classOfStatus` of the base). The
extended code, else the code, is the `reason` of the error.

| Yandex code                                                                                                                                                                                 | Error                    |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------ |
| `NoCredentials`, `Unauthenticated`, `Unauthorized`, `AccountNotFound`, `FolderNotFound`, `WrongSMSChannelState`, `SMSChannelIsBanned`, `SMSChannelNotFound`; `AuthorizationError`; 401, 403 | `SmsAuthenticationError` |
| `InvalidPhoneNumberRegion`                                                                                                                                                                  | `SmsInvalidNumberError`  |
| `InvalidParameter`, `InvalidAttribute`, `InvalidMessageAttribute`, `MessageLimitExceeded`, `SMSBodyWithMixedWords`, `SMSSandboxNumberNotVerified`; `UserError`; another 4xx                 | `SmsRejectedError`       |
| `TooManyRequests`; `ThrottlingException`; 429                                                                                                                                               | `SmsQuotaError`          |
| 502, 503; not reached                                                                                                                                                                       | `SmsUnavailableError`    |
| 408, 504; the client's or the call's time limit                                                                                                                                             | `SmsTimeoutError`        |
| another 5xx; a `200` without a `MessageId`                                                                                                                                                  | `SmsProviderError`       |

A channel that may not send (its state, a ban, none found) is an authentication error: the
account's setup, not the message. The cloud sends 20 SMS requests a second at most and 100 SMS a
month until the quota is raised through support.

Relied on, read 2026-12-19:

- [SMS in Cloud Notification Service](https://yandex.cloud/en/docs/notifications/concepts/sms):
  Russian numbers in E.164 only, the shared and the individual sender, the default channel, the
  SMS templates (registered texts, `CNS.SMS.TemplateARN`), the sandbox and its test numbers.
- [Publish](https://yandex.cloud/en/docs/notifications/api-ref/publish): `POST
https://notifications.yandexcloud.net/`, `Action`, `Message`, `PhoneNumber`, `ResponseFormat`,
  `MessageAttributes.entry.N.key` / `.value`, the attributes `AWS.SNS.SMS.SenderID` and
  `AWS.SNS.SMS.SMSType`, the status `200`, the errors of `Publish`.
- [Sending an HTTP API request](https://yandex.cloud/en/docs/notifications/api-ref/send-request):
  the form body, `Authorization: Bearer <IAM token>`, AWS Signature V4 for a static key, the
  `editor` role.
- [Errors](https://yandex.cloud/en/docs/notifications/api-ref/common-errors): the JSON and XML
  error answers and the common and SMS codes.
- [Quotas and limits](https://yandex.cloud/en/docs/notifications/concepts/limits): 1,600
  characters (10 segments), 20 SMS requests a second, 100 SMS a month.
- [Logs](https://yandex.cloud/en/docs/notifications/concepts/logging): the logs of Cloud
  Logging, the only place of a status.
- [AWS CLI](https://yandex.cloud/en/docs/notifications/tools/aws-cli) and
  [AWS SDK for JavaScript](https://yandex.cloud/en/docs/notifications/tools/sdk-javascript): the
  region `ru-central1`, an SNS client (so the signing name `sns`), an SMS with its sender name,
  `MessageId` of the answer.
- [Release notes](https://yandex.cloud/en/docs/notifications/release-notes): General
  Availability in Q2 2026.

The docs do not show the body of a `Publish` answer, say that `SubCode` is the extended code of
the error tables, name the region and the service of the signature outside the SDK pages, nor
say how a channel other than the default one is chosen in `Publish` or whether `Publish` with an
IAM token needs the cloud (`GetSMSAttributes` documents an `Account` parameter for that,
`Publish` none). The driver reads the id in the places above, looks both codes up, signs for
`ru-central1` / `sns`, and sends neither a channel nor an account. `CNS.SMS.TemplateARN` (a
message is not sent unless its text matches that template) is not sent. Not checked on an account
yet: the live test does it.

## Tests

`smsSuite` and the driver's own checks run against a fake of the API on a local HTTP server
(`vitestKit.useHttpServer` of `@leyyo/test`) through `@leyyo/http-fetch`; no test reaches the
network. The signature of a static key is computed again in the test from the request the server
got.

`test/live.test.ts` sends one real SMS when these are set, and is skipped otherwise; it prints no
value:

```sh
SMS_YANDEX_ACCESS_KEY_ID=<the ID of the static access key> \
SMS_YANDEX_SECRET_ACCESS_KEY=<its secret key> \
SMS_YANDEX_FROM=<a registered sender name, or none for the default channel> \
SMS_YANDEX_TEST_TO=<a Russian number, E.164; a verified test number in the sandbox> \
npx vitest run test/live.test.ts
```
