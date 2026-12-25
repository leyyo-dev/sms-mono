<!-- prettier-ignore-start -->
<!-- banner:start -->
```text
 ░███████ ░█████████████  ░███████  ░██████ ░██    ░██    ░██ ░███████
░██       ░██   ░██   ░██░██░██████      ░██░██    ░██    ░██░██
 ░███████ ░██   ░██   ░██ ░███████  ░███████ ░██  ░████  ░██  ░███████
       ░██░██   ░██   ░██       ░██░██   ░██  ░██░██ ░██░██         ░██
 ░███████ ░██   ░██   ░██ ░███████  ░█████░██  ░███   ░███    ░███████
```
<!-- banner:end -->
<!-- prettier-ignore-end -->

🟩 leyyo
🟩 sms
🟩 aws
🟩 pinpoint
🟩 experimental

🟦 typescript

🟥 x-be-component
🟥 x-mr-child

Stability: experimental, no stability promise yet.

# @leyyo/sms-aws

The [AWS End User Messaging SMS](https://docs.aws.amazon.com/sms-voice/latest/userguide/what-is-sms-mms.html)
driver of the Leyyo SMS senders (formerly Amazon Pinpoint SMS and Voice, API v2):
`SendTextMessage` through the AWS SDK (`@aws-sdk/client-pinpoint-sms-voice-v2`). The API needs
SigV4 signing, which only the SDK does well (`docs/design.md`). It extends `SmsBase` of
`@leyyo/sms`, so it has the same `send`, setup, health check, metrics and errors as every SMS
driver.

```ts
import { SMS_AWS_CONFIG, SmsAws } from '@leyyo/sms-aws';

SmsAws.configure(SMS_AWS_CONFIG); // `main`, SMS_AWS_*
// or: SmsAws.configure({ region: 'eu-west-1', originationIdentity: 'pool-...' })
//       .native({ logger: console }); // the SDK's own client config
```

| Option                   | `SMS_AWS_*`                | Default                    | What it is                                                                                                    |
| ------------------------ | -------------------------- | -------------------------- | ------------------------------------------------------------------------------------------------------------- |
| `region`                 | `REGION`                   | the SDK's (`AWS_REGION`)   | the AWS region of the account                                                                                 |
| `accessKeyId`            | `ACCESS_KEY_ID`            | the SDK's credential chain | the access key (secret)                                                                                       |
| `secretAccessKey`        | `SECRET_ACCESS_KEY`        | none                       | its secret; required with `accessKeyId`                                                                       |
| `sessionToken`           | `SESSION_TOKEN`            | none                       | the session token of temporary keys                                                                           |
| `profile`                | `PROFILE`                  | none                       | a profile of `~/.aws/config`, SSO included                                                                    |
| `roleArn`                | `ROLE_ARN`                 | none                       | a role assumed with the base credentials                                                                      |
| `roleSessionName`        | `ROLE_SESSION_NAME`        | the SDK's                  | the session name of the role                                                                                  |
| `externalId`             | `EXTERNAL_ID`              | none                       | the external id the role's trust policy asks for                                                              |
| `webIdentityTokenFile`   | `WEB_IDENTITY_TOKEN_FILE`  | none                       | a web identity token file, with `roleArn`                                                                     |
| `endpoint`               | `ENDPOINT`                 | the region's               | the address of the API (a VPC endpoint, a test)                                                               |
| `insecure`               | `INSECURE_REASON`          | none                       | `{ reason }`: the exception from the transport policy of `@leyyo/core` for an `http://` endpoint off loopback |
| `originationIdentity`    | `ORIGINATION_IDENTITY`     | none (AWS picks one)       | the sender without a `from`: a number, sender id or pool, by id or ARN                                        |
| `messageType`            | `MESSAGE_TYPE`             | the account's              | `TRANSACTIONAL` or `PROMOTIONAL`                                                                              |
| `configurationSetName`   | `CONFIGURATION_SET_NAME`   | none                       | the configuration set (name or ARN): event destinations, the `Context`                                        |
| `maxPrice`               | `MAX_PRICE`                | none                       | the most a message may cost, US dollars (`0.05`)                                                              |
| `keyword`                | `KEYWORD`                  | none                       | the program name of a registered US short code                                                                |
| `protectConfigurationId` | `PROTECT_CONFIGURATION_ID` | none                       | the protect configuration of every message                                                                    |
| `isDryRun`               | `IS_DRY_RUN`               | `false`                    | `DryRun`: AWS checks the messages, sends none, charges nothing                                                |
| `reportTopicArn`         | `REPORT_TOPIC_ARN`         | none                       | the ARN of the Amazon SNS topic of the delivery reports; `report` needs it                                    |
| `from`                   | `FROM`                     | none                       | the sender of the messages that give none                                                                     |
| `connectTimeoutMs`       | `CONNECT_TIMEOUT_MS`       | 10 seconds                 | the connect of every request                                                                                  |
| `callTimeoutMs`          | `CALL_TIMEOUT_MS`          | 1 minute                   | one send; also the SDK's request limit; `0` for none                                                          |
| `eager`                  | `EAGER`                    | off                        | open the connection at start, not on its first send; `SMS_EAGER` wins over it                                 |

Since 2026-12-02 (common-1660) an `endpoint` that leaves the machine without TLS (`http://` off loopback) is refused when the connection is attached, or at start for a config (`leyyo.core.transport.refused`); before, it went to the SDK as it was. `insecure: { reason }` (`SMS_AWS_INSECURE_REASON`) or the trusted network of the deployment (`TRANSPORT_TRUSTED_HOSTS`) lets it through; loopback needs neither.

The region and the credentials are those of `@leyyo/cloud-aws` (the region also from
`AWS_REGION`); half a key pair, two sources or a role option without `roleArn` fail at connect
(`leyyo.cloud.aws.*`). `region`, the credentials, `endpoint`, `originationIdentity` and `reportTopicArn` are sealed.
`.native(...)` takes the SDK's client config (`PinpointSMSVoiceV2ClientConfig`: a credential
provider, `logger`, `useFipsEndpoint`, ...); `region`, `endpoint`, `maxAttempts`, `requestHandler`
and, when the options name a credential source, `credentials` are the driver's: given there, they
are overridden and the open warns.

**Behaviour change (2026-12-25):** a read of the credentials (given ones or the SDK's default chain) that fails, or
outlasts `callTimeoutMs`, leaves the recipients `unsent`, no longer `unknown`: no message left yet (sms-t1130,
sms-t1132). Sends share one read, and the time limit of one never fails another (sms-t1131).

## How it sends

- **Connect** makes no call (a sending-only IAM policy may allow nothing else), so a wrong key
  shows at the first send and `ping` only checks that the connection is open. `close` destroys
  the SDK's client.
- **The SDK** is loaded by the first open (`await import(...)`): importing the driver or starting
  the application loads none of it, so a process whose connection never sends never loads it; an
  eager connection (`SMS_AWS_EAGER=true`) loads it at start (sms-t294). The package exports none of the SDK
  (`SmsAwsNative` is the type of `.native(...)`).
- **The SDK** tries every call once (`maxAttempts: 1`, `docs/design.md`); the send's
  `AbortSignal` is its `abortSignal`, `connectTimeoutMs` and `callTimeoutMs` its request handler's
  `connectionTimeout` and `requestTimeout`. The API speaks AWS JSON 1.0
  (`X-Amz-Target: PinpointSMSVoiceV2.SendTextMessage`, signing name `sms-voice`).
- **One recipient per call**: `SendTextMessage` takes one `DestinationPhoneNumber` (E.164, `+`
  kept), so a message to several goes as several calls, four at a time (`deliverEach` of the
  base). A number AWS refuses (opted out, a blocked or not enabled country, an invalid number) is
  a refused result with its error class as `reason`; any other error (credentials, a quota) stops
  the send; when every number is refused the first error is thrown.
- **Request**: `OriginationIdentity` (the message's `from`, else the connection's `from`, else
  `originationIdentity`; without any, AWS picks an identity of the account), `MessageBody`,
  `MessageType`, `ConfigurationSetName`, `MaxPrice`, `Keyword`, `ProtectConfigurationId`,
  `DryRun`, `TimeToLive` (`validityMs` in seconds, rounded up) and `Context`.
- **`Context`** (written to the events of the configuration set): the `reference` as
  `reference`, then the tags (`kind=receipt` as the key `kind` and the value `receipt`, `rental` as
  `rental: 'true'`). AWS takes at most 5 entries, keys of 1 to 100 characters without spaces and
  values of 1 to 1,000 characters; what does not fit (a sixth entry, a key with a space or taken
  already, a too long key or value) is dropped.
- **Refused before the call** (`SmsInvalidError` with the `field`):

  | What                                                                                   | `field`    |
  | -------------------------------------------------------------------------------------- | ---------- |
  | a `template`: `SendTextMessage` sends a text only                                      | `template` |
  | a `sendAt`: the API does not schedule                                                  | `send-at`  |
  | a text longer than 1,600 characters (`MessageBody`)                                    | `text`     |
  | a sender with a space (`OriginationIdentity` takes `[A-Za-z0-9_:/+-]` only)            | `from`     |
  | a `validityMs` under 5 seconds or over 72 hours (`TimeToLive` is 5 to 259,200 seconds) | `validity` |

- **Dropped**: what does not fit into `Context` (above).
- **Not mapped**: `DestinationCountryParameters` (India's entity and template ids),
  `MessageFeedbackEnabled`; through `native.send(...)` they are at hand.
- **Answer**: the `MessageId` of each recipient is its `messageId`, and the first one the
  message's. The API answers no segment count, so `segments` is the base's count.

**Amazon SNS** `Publish` with a `PhoneNumber` is the older way to send an SMS on AWS. It is not
the driver: SNS now hands its SMS to End User Messaging anyway, and it has no configuration set,
no `Context`, no protect configuration and no dry run; a sender is picked with message attributes
(`AWS.SNS.SMS.SenderID`, `AWS.MM.SMS.OriginationNumber`), and an origination identity needs a
resource policy before SNS may use it. End User Messaging is the API AWS develops.

## Delivery reports

End User Messaging SMS writes the events of a message (`TEXT_QUEUED`, `TEXT_SUCCESSFUL`,
`TEXT_DELIVERED`, `TEXT_BLOCKED`, ...) to the event destinations of its configuration set
(`configurationSetName`): CloudWatch, Firehose or Amazon SNS. Only Amazon SNS reaches a webhook,
through an HTTP/S subscription of the topic, and `report` reads what that subscription posts. It
needs `@leyyo/http` and an http-client provider (`@leyyo/http-fetch`) for the two calls it makes
to Amazon SNS (the certificate, the confirmation); sending needs neither.

```ts
SmsAws.configure({
  region: 'eu-west-1',
  configurationSetName: 'velo',
  reportTopicArn: 'arn:aws:sns:eu-west-1:123456789012:velo-sms-events',
});

@HttpApi('/sms')
class SmsReportApi {
  @Post('/aws/reports')
  @SmsReports('aws') // @leyyo/sms-http: hands the call to `report`, 401 for one it refuses
  @Input('unknown')
  @Output('undefined')
  @Status(204)
  aws(_input: unknown, ctx?: HandlerContext): Promise<void> {
    for (const report of ctx?.get(SMS_REPORTS) ?? []) {
      // report.messageId, report.status ('sent', 'delivered', 'failed', ...), report.reason
    }
    return Promise.resolve();
  }
}
```

- **Setting it up**: an Amazon SNS topic whose access policy lets `sms-voice.amazonaws.com`
  publish (AWS's console makes one with "New Amazon SNS topic"); an Amazon SNS event destination
  of the configuration set with the SMS events; an HTTPS subscription of the topic to
  `https://<host>/sms/aws/reports` with **raw message delivery off** (its default); the ARN of
  the topic as `reportTopicArn` (`SMS_AWS_REPORT_TOPIC_ARN`). A topic signs with
  `SignatureVersion` 1 (SHA-1) unless its attribute says 2:

  ```sh
  aws sns set-topic-attributes --topic-arn <the topic> \
    --attribute-name SignatureVersion --attribute-value 2
  aws sns subscribe --topic-arn <the topic> --protocol https \
    --notification-endpoint https://<host>/sms/aws/reports
  ```

- **The topic.** Amazon SNS signs the messages of every topic of every account with the same
  certificates, so a valid signature alone says only "from Amazon SNS". `TopicArn` of the message
  must equal `reportTopicArn`; another one is refused before anything is fetched. Without
  `reportTopicArn` no report is read (`leyyo.sms.aws.missing-report-topic`).
- **The signature**, as AWS documents it: the string to sign is `{name}\n{value}\n` for `Message`,
  `MessageId`, `Subject` (only when the message has one), `Timestamp`, `TopicArn`, `Type` of a
  `Notification`, and for `Message`, `MessageId`, `SubscribeURL`, `Timestamp`, `Token`,
  `TopicArn`, `Type` of a `SubscriptionConfirmation` or `UnsubscribeConfirmation`; `Signature`
  (base64) is its SHA1withRSA signature for `SignatureVersion` 1 and its SHA256withRSA signature
  for 2, under the public key of the X.509 certificate at `SigningCertURL` (`node:crypto`:
  `X509Certificate`, `createVerify`). A signed field with a line break (but `Message` and
  `Subject`) is refused, as AWS's own validator does.
- **The certificate** is fetched only from an address that is `https`, on the default port,
  without credentials or a query, ends in `.pem`, and whose host is a regional endpoint of Amazon
  SNS: `^sns\.[a-z0-9-]{3,}\.amazonaws\.com(\.cn)?$` (`sns.<region>.amazonaws.com`, the China
  regions under `.amazonaws.com.cn`), the default pattern of AWS's message validator. Otherwise
  the sender of a forged message would name its own certificate, or a host for this server to
  call. It is fetched once per address through `HttpClient` of `@leyyo/http` (one attempt, 10
  seconds, 64 KiB, no correlation id) and its key kept (the last 8 addresses); a certificate
  outside its validity is refused. The chain of the certificate is not checked: it comes over TLS
  from the Amazon SNS host, as in AWS's validator.
- **The confirmation.** Amazon SNS first posts a `SubscriptionConfirmation`. When its topic and
  signature hold, the driver confirms it with a `GET` of its `SubscribeURL` (the same host rule)
  and answers no reports; the subscription then delivers. So whoever may subscribe an endpoint to
  the topic of `reportTopicArn` gets it confirmed: keep the topic's access policy to the account.
  An `UnsubscribeConfirmation` is verified and answered with no reports; its `SubscribeURL`
  (which would subscribe again) is never visited.
- **Refused** (`SmsReportSignatureError`, 401): a body that is no JSON object, another `Type`,
  another topic, a missing signed field, a `SignatureVersion` other than 1 and 2, a certificate
  address off Amazon SNS, an answer that is no certificate, a signature that does not match, and
  a delivery with `x-amz-sns-rawdelivery: true` (raw message delivery posts the event alone,
  without a signature: nothing could be verified). When Amazon SNS cannot be reached for the
  certificate or the confirmation, the error of the client is thrown instead (a 5xx, so Amazon
  SNS delivers again).
- **The reports**: one for a `Notification` whose `Message` is an SMS event (`eventType`
  `TEXT_*`) with a `messageId`; `destinationPhoneNumber` is `to`, `eventTimestamp` (Unix
  milliseconds) `at`, `messageStatus` the provider's status, and `messageStatusDescription` the
  `reason` of a message that is not on its way or delivered. Voice and MMS events, and a message
  that is no event, give none. `isFinal`, `context` (the `reference` and the tags of the send),
  the parts and the price are not in `SmsReport`.

  | `messageStatus`                                                                                     | `status`    |
  | --------------------------------------------------------------------------------------------------- | ----------- |
  | `ACCEPTED`, `QUEUED`                                                                                | `queued`    |
  | `SENT`, `PENDING`, `SUCCESSFUL` (accepted by the carrier)                                           | `sent`      |
  | `DELIVERED`                                                                                         | `delivered` |
  | `FAILED`, `UNREACHABLE`, `CARRIER_UNREACHABLE`                                                      | `failed`    |
  | `TTL_EXPIRED`                                                                                       | `expired`   |
  | `INVALID`, `INVALID_MESSAGE`, `BLOCKED`, `CARRIER_BLOCKED`, `SPAM`, `UNROUTABLE`, `PROTECT_BLOCKED` | `rejected`  |
  | `UNKNOWN`, anything else                                                                            | `unknown`   |

  AWS notes that, depending on the country, `TEXT_SUCCESSFUL` may stand for `TEXT_DELIVERED`
  (a carrier that sends no handset receipt), and that a final event may take up to 72 hours,
  after which the status is `UNKNOWN`.

Relied on, read 2026-12-19:

- [Verifying the signatures of Amazon SNS messages](https://docs.aws.amazon.com/sns/latest/dg/sns-verify-signature-of-message.html)
  and [its steps](https://docs.aws.amazon.com/sns/latest/dg/sns-verify-signature-of-message-verify-message-signature.html):
  `SignatureVersion` 1 is SHA-1 and 2 SHA-256, the fields of the string to sign per `Type` in
  byte order, each as name, line break, value, line break, the certificate from `SigningCertURL`
  over HTTPS on a trusted AWS domain (`https://sns.us-east-1.amazonaws.com`), "reject any message
  with an unexpected TopicArn".
- [Configuring the message signature version](https://docs.aws.amazon.com/sns/latest/dg/sns-verify-signature-of-message-configure-message-signature.html):
  topics default to `SignatureVersion` 1; the `set-topic-attributes` command.
- [HTTP/HTTPS subscription confirmation JSON format](https://docs.aws.amazon.com/sns/latest/dg/http-subscription-confirmation-json.html)
  and [notification JSON format](https://docs.aws.amazon.com/sns/latest/dg/http-notification-json.html):
  the fields of both messages, "visit the `SubscribeURL`" to confirm, `Subject` only when given.
- [Amazon SNS raw message delivery](https://docs.aws.amazon.com/sns/latest/dg/sns-large-payload-raw-message-delivery.html):
  the header `x-amz-sns-rawdelivery: true` and a body without the JSON formatting.
- [`aws-js-sns-message-validator`](https://github.com/aws/aws-js-sns-message-validator/blob/master/index.js)
  of AWS: the host pattern `/^sns\.[a-zA-Z0-9\-]{3,}\.amazonaws\.com(\.cn)?$/`, the `.pem` path
  without a query, no line breaks in the signed fields, a 64 KiB and 10 second limit on the
  certificate, `RSA-SHA1` / `RSA-SHA256`.
- [Event types for SMS, MMS, and voice](https://docs.aws.amazon.com/sms-voice/latest/userguide/configuration-sets-event-types.html)
  and [Example event data](https://docs.aws.amazon.com/sms-voice/latest/userguide/configuration-sets-event-format.html):
  the `TEXT_*` event types, the SMS event (`eventType`, `eventTimestamp`, `isFinal`,
  `destinationPhoneNumber`, `messageId`, `messageStatus` with its values,
  `messageStatusDescription`, `context`), the 72 hours.
- [Create an Amazon SNS event destination](https://docs.aws.amazon.com/sms-voice/latest/userguide/configuration-sets-sns-add.html)
  and [Amazon SNS access policy](https://docs.aws.amazon.com/sms-voice/latest/userguide/configuration-sets-sns-creating-role.html):
  the event destination and the policy for `sms-voice.amazonaws.com`.

## Errors

The SDK's error `name` with its `Reason` first, then the name, then the status
(`$metadata.httpStatusCode`, `classOfStatus` of the base). Every error of the API comes with
status 400 except `InternalServerException` (500):

| Name (`Reason`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | Error                    |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------ |
| `AccessDeniedException` (`ACCOUNT_DISABLED`, ...), `ResourceNotFoundException` (a sender or configuration set), `ConflictException` (`DESTINATION_PHONE_NUMBER_NOT_VERIFIED` of the sandbox, `NO_ORIGINATION_IDENTITIES_FOUND`, `RESOURCE_NOT_ACTIVE`, `NUMBER_CAPABILITIES_MISMATCH`, `MESSAGE_TYPE_MISMATCH`, `KEYWORD_MISMATCH`), `ValidationException` (`SENDER_ID_NOT_REGISTERED`, `SENDER_ID_NOT_SUPPORTED`, `SENDER_ID_REQUIRES_REGISTRATION`, `INVALID_IDENTITY_FOR_DESTINATION_COUNTRY`, `RESOURCE_NOT_ACCESSIBLE`); the credential errors of AWS (`UnrecognizedClientException`, `InvalidSignatureException`, `ExpiredTokenException`, ...); 401, 403 | `SmsAuthenticationError` |
| `ValidationException` (`DESTINATION_COUNTRY_BLOCKED`, `COUNTRY_NOT_ENABLED`, `INTERNATIONAL_SENDING_NOT_SUPPORTED`, or `DestinationPhoneNumber` among its `Fields`), `ConflictException` (`DESTINATION_COUNTRY_BLOCKED_BY_PROTECT_CONFIGURATION`)                                                                                                                                                                                                                                                                                                                                                                                                               | `SmsInvalidNumberError`  |
| `ConflictException` (`DESTINATION_PHONE_NUMBER_OPTED_OUT`, `DESTINATION_PHONE_NUMBER_BLOCKED_BY_PROTECT_NUMBER_OVERRIDE`, another reason), another `ValidationException`; another 4xx                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | `SmsRejectedError`       |
| `ServiceQuotaExceededException` (a spend limit, ...), `ThrottlingException`, `ValidationException` (`PRICE_OVER_THRESHOLD` of `maxPrice`, `REQUESTED_SPEND_LIMIT_HIGHER_THAN_SERVICE_LIMIT`); 429                                                                                                                                                                                                                                                                                                                                                                                                                                                               | `SmsQuotaError`          |
| `ServiceUnavailable`; 502, 503; AWS not reached                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | `SmsUnavailableError`    |
| the SDK's `TimeoutError`, the send's signal (`AbortError`); 408, 504                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | `SmsTimeoutError`        |
| `InternalServerException`; another 5xx; an answer without a `MessageId`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | `SmsProviderError`       |

AWS documents the reasons as lists, not which one each case of `SendTextMessage` answers; the
mapping follows their names.

Relied on: [SendTextMessage](https://docs.aws.amazon.com/pinpoint/latest/apireference_smsvoicev2/API_SendTextMessage.html)
(the fields, `TimeToLive` 5 to 259,200 seconds, `MessageBody` up to 1,600 characters, `Context`
up to 5 entries, keys up to 100 and values up to 1,000 characters, the `OriginationIdentity`
pattern, `MaxPrice`, the errors and their status), the `Reason` values and `Fields` of the exceptions
as `@aws-sdk/client-pinpoint-sms-voice-v2` 3.1175 declares them (its
`AwsJson1_0Protocol`, the target `PinpointSMSVoiceV2`, the signing name `sms-voice`), and
[origination identities for Amazon SNS](https://docs.aws.amazon.com/sns/latest/dg/channels-sms-originating-identities.html),
read 2026-11-21.

## Tests

`smsSuite` and the driver's own checks run against a fake of the API on a local HTTP server
(`vitestKit.useHttpServer` of `@leyyo/test`), reached through the SDK's `endpoint` with fixed fake
credentials; the fake answers JSON 1.0 errors (`__type`, `Reason`, `Fields`). The delivery
reports (sms-t990, sms-t991, sms-t1019, sms-t1020) run against a fake of Amazon SNS that serves the
certificate of a key pair made by the test: an X.509 certificate written as DER by the test
(`test/sns-api.ts`; Node.js makes key pairs but no certificates), so the driver reads it with
`X509Certificate` as it reads Amazon's. No test reaches the network.

`test/live.test.ts` sends one real SMS when these are set, and is skipped otherwise; it prints no
value:

```sh
SMS_AWS_REGION=<the region> \
SMS_AWS_ORIGINATION_IDENTITY=<a number, sender id or pool of the account> \
SMS_AWS_TEST_TO=<the recipient, E.164> \
npx vitest run test/live.test.ts
```

The credentials come from `SMS_AWS_ACCESS_KEY_ID` with `SMS_AWS_SECRET_ACCESS_KEY`, a
`SMS_AWS_PROFILE` or `SMS_AWS_ROLE_ARN`, else from the SDK's chain (`AWS_PROFILE`,
`AWS_ACCESS_KEY_ID`, a role); `SMS_AWS_FROM` may stand for the
origination identity. A sandbox account sends only to verified numbers. Run it in
`workspaces/aws`.
