<!-- prettier-ignore-start -->
<!-- banner:start -->
```text
 ░███████ ░█████████████  ░███████
░██       ░██   ░██   ░██░██
 ░███████ ░██   ░██   ░██ ░███████
       ░██░██   ░██   ░██       ░██
 ░███████ ░██   ░██   ░██ ░███████

          ░██░██░██                 ░██
          ░██   ░██                 ░██
 ░██████  ░██░██░████████  ░██████  ░████████  ░██████
      ░██ ░██░██░██    ░██      ░██ ░██    ░██      ░██
 ░███████ ░██░██░██    ░██ ░███████ ░██    ░██ ░███████
░██   ░██ ░██░██░███   ░██░██   ░██ ░███   ░██░██   ░██
 ░█████░██░██░██░██░█████  ░█████░██░██░█████  ░█████░██
```
<!-- banner:end -->
<!-- prettier-ignore-end -->

🟩 leyyo
🟩 sms
🟩 alibaba
🟩 aliyun
🟩 http
🟩 experimental

🟦 typescript

🟥 x-be-component
🟥 x-mr-child

Stability: experimental, no stability promise yet.

# @leyyo/sms-alibaba

The [Alibaba Cloud SMS](https://www.alibabacloud.com/product/sms) driver of the Leyyo SMS senders:
`SendSms` (API 2017-05-25) for templates, or `SendMessageWithTemplate` (API 2018-05-01) for the
templates an international-site account sends to the Chinese mainland (`templateApi`), and
`SendMessageToGlobe` (API 2018-05-01) for texts, over
the RPC API of Dysmsapi through `HttpClient` of `@leyyo/http`, without Alibaba's SDK. The
parameters go in a form body; every request is signed with ACS3-HMAC-SHA256, the signature V3 of
Alibaba Cloud OpenAPI, in the `Authorization` header (`alibabaCloudSigner` of
`@leyyo/http-signers`). It extends `SmsBase` of
`@leyyo/sms`, so it has the same `send`, setup, health check, metrics and errors as every SMS
driver. The application attaches an http-client provider (`@leyyo/http-fetch`,
`@leyyo/http-axios`).

```ts
import { FetchProvider } from '@leyyo/http-fetch';
import { SMS_ALIBABA_CONFIG, SmsAlibaba } from '@leyyo/sms-alibaba';

FetchProvider.create().client({ timeoutMs: 30_000 }).attach();
SmsAlibaba.configure(SMS_ALIBABA_CONFIG); // `main`, SMS_ALIBABA_*
```

| Option            | `SMS_ALIBABA_*`      | Default                          | What it is                                                                                                      |
| ----------------- | -------------------- | -------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| `accessKeyId`     | `ACCESS_KEY_ID`      | required                         | the AccessKey id of a RAM user allowed to send                                                                  |
| `accessKeySecret` | `ACCESS_KEY_SECRET`  | required                         | the AccessKey secret; it signs every request                                                                    |
| `baseUrl`         | `BASE_URL`           | `https://dysmsapi.aliyuncs.com/` | the region's API; Singapore's for an international account                                                      |
| `insecure`        | `INSECURE_REASON`    | none                             | `{ reason }`: the exception from the transport policy of `@leyyo/core` for an `http://` baseUrl off loopback    |
| `signName`        | `SIGN_NAME`          | none                             | `SignName`: the approved signature of template messages (required)                                              |
| `smsUpExtendCode` | `SMS_UP_EXTEND_CODE` | the signature's                  | `SmsUpExtendCode` of template messages                                                                          |
| `messageType`     | `MESSAGE_TYPE`       | Alibaba's                        | `Type` of a text: `OTP`, `NOTIFY` or `MKT`                                                                      |
| `templateApi`     | `TEMPLATE_API`       | `send-sms`                       | the operation of a template: `send-sms` (`SendSms`) or `send-message-with-template` (`SendMessageWithTemplate`) |
| `from`            | `FROM`               | none                             | the sender id of the texts that give none; Alibaba's default without                                            |
| `callTimeoutMs`   | `CALL_TIMEOUT_MS`    | 1 minute                         | one send; also the client's limit; `0` for none                                                                 |
| `eager`           | `EAGER`              | off                              | open the connection at start, not on its first send; `SMS_EAGER` wins over it                                   |

Since 2026-12-02 (common-1660) an `http://` `baseUrl` off loopback is refused when the connection is attached, or at start for a config (`leyyo.core.transport.refused`), not on its first call; `insecure: { reason }` (`SMS_ALIBABA_INSECURE_REASON`) or the trusted network of the deployment (`TRANSPORT_TRUSTED_HOSTS`) lets it through; loopback needs neither.

`accessKeyId`, `accessKeySecret`, `baseUrl` and `signName` are sealed. The package
exports the addresses of the regions: `SMS_ALIBABA_BASE_URL` (`dysmsapi.aliyuncs.com`, the Chinese
mainland), `SMS_ALIBABA_SINGAPORE_BASE_URL` (`dysmsapi.ap-southeast-1.aliyuncs.com`, the one of
international accounts, reachable from everywhere), `SMS_ALIBABA_JAKARTA_BASE_URL`
(`ap-southeast-5`) and `SMS_ALIBABA_FRANKFURT_BASE_URL` (`eu-central-1`). The client sends no
correlation id and no baggage. `connectTimeoutMs` is not used: opening makes no call.

## How it sends

- **Connect** makes no call: a key allowed only to send may read nothing else, so a wrong key
  shows at the first send, and `ping` only checks that the connection is open.
- **A template** goes as one `SendSms` to all the recipients (at most 1,000): `PhoneNumbers`
  (the numbers without their `+`, comma-joined; a Chinese mainland number keeps its `86`, which
  Alibaba takes), `SignName` (the connection's `signName`), `TemplateCode` (`template.id`),
  `TemplateParam` (the JSON of `template.data`, left out without data), `SmsUpExtendCode`, `OutId`
  (`reference`). `SendSms` answers one `BizId` for all of them: it is the message's `messageId`,
  every recipient is accepted, and there is no id or part count per recipient (Alibaba tells the
  delivery of each later, by `BizId`).
- **A template with `templateApi: 'send-message-with-template'`** goes as
  `SendMessageWithTemplate` (2018-05-01) instead, the operation of the international site for
  the Chinese mainland: one recipient per call, four at a time (`deliverEach` of the base), with
  `To` (the number without its `+`), `From` (the connection's `signName`: the signature of
  Send to Chinese Mainland > Signatures), `TemplateCode` (`template.id`, of Send to Chinese
  Mainland > Message Templates), `TemplateParam` (the JSON of `template.data`, left out without
  data) and `SmsUpExtendCode`. Its `MessageId` is the recipient's `messageId`, its `Segments` the
  recipient's `segments`; a number Alibaba refuses is a refused result. The RAM user needs
  `dysms:SendMessageWithTemplate`. Nothing tells the driver which site an account is of, so the
  option chooses: without it every template goes through `SendSms`, as before.
- **A text** goes as `SendMessageToGlobe`, one recipient per call, four at a time (`deliverEach` of
  the base): `To` (the number without its `+`), `From` (the sender id, or a number without its
  `+`; Alibaba's default without one), `Message`, `Type` (`messageType`), `TaskId`
  (`reference`), `ValidityPeriod` (`validityMs` in seconds, rounded up). Its `MessageId` is the
  recipient's `messageId`, its `Segments` the recipient's `segments`. A number Alibaba refuses
  (an invalid number, a blocked content) is a refused result with its error class as `reason`;
  any other error stops the send; when every number is refused the first error is thrown.
- **Refused before the call** (`SmsInvalidError` with the `field`):

  | What                                                                                          | `field`    |
  | --------------------------------------------------------------------------------------------- | ---------- |
  | a template without `signName`: the signature is the sender of a template message              | `from`     |
  | a template to more than 1,000 numbers                                                         | `to`       |
  | a text to a Chinese mainland number (`+86`): `SendMessageToGlobe` does not send there         | `to`       |
  | a `sendAt`: neither API schedules                                                             | `send-at`  |
  | a `validityMs` with a template: `SendSms` has no validity                                     | `validity` |
  | `send-message-with-template`: a number outside the Chinese mainland (not `+86`)               | `to`       |
  | `send-message-with-template`: a `validityMs` (the unit of `ValidityPeriod` is not documented) | `validity` |

- **Dropped**: `tags` (neither API keeps them); the `from` of a template message (`SendSms` has
  no sender id; the signature stands for it, and is the `From` of `SendMessageWithTemplate`); the
  `reference` of a template sent through `SendMessageWithTemplate`, which has no field for it.
- **Errors in a 200 answer**: both APIs answer their refusals with 200 and a status other than
  `OK` (`Code` of `SendSms`, `ResponseCode` of `SendMessageToGlobe`); the driver throws the class
  of that code. The gateway answers a wrong key or signature with a 4xx and its `Code`.
- No retries (`docs/design.md`).

## Delivery reports

`report` reads the HTTP batch push of delivery receipts (`SmsReport`, a JSON array), checked by
the secret of its address: give Alibaba the push address with `?secret=<reportSecret>`
(`SMS_ALIBABA_REPORT_SECRET`), since Alibaba signs no push. The `messageId` is `biz_id` (the
`BizId` of a send); `success` decides `delivered` or `failed`, `err_code` is the reason. The times
of a receipt have no documented time zone and are left out. Alibaba expects the answer
`{"code":0}`; a route answers it itself.

## Errors

The codes of `SendSms` (`isv.X`, `isp.X`) and of `SendMessageToGlobe` (the same `X` alone) are
read alike; the gateway's codes by their start; then the status (`classOfStatus` of the base):

| Code                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | Error                    |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------ |
| `InvalidAccessKeyId.*`, `SignatureDoesNotMatch`, `IncompleteSignature`, `InvalidSecurityToken`, `Forbidden.*`, `NoPermission`, `RAM_PERMISSION_DENY`, `FORBIDDEN_ACTION`, `DENY_IP_RANGE`, `PRODUCT_UN_SUBSCRIPT`, `PRODUCT_UNSUBSCRIBE`, `PRODUCT_NOT_SUBSCRIBED`, `ACCOUNT_NOT_EXISTS`, `ACCOUNT_ABNORMAL`, `ACCOUNT_ILLEGAL`, `SECURITY_FROZEN_ACCOUNT`, `SMS_SIGNATURE_ILLEGAL`, `SMS_SIGN_ILLEGAL`, `SIGN_STATE_ILLEGAL`, `INVALID_SENDERID`, `REJECTED_SENDERID_NOT_AVAILABLE`, `SENDERID_BLACKLISTED`, `IMDA_COMPANY_REQUIRE_LOA`; 401, 403 | `SmsAuthenticationError` |
| `Throttling.*`, `QuotaExceeded`, `BUSINESS_LIMIT_CONTROL`, `DAY_LIMIT_CONTROL`, `MONTH_LIMIT_CONTROL`, `QPS_LIMIT_CONTROL`, `SYSTEM_LIMIT_CONTROL`, `FREQUENCY_LIMIT_DAY`, `ALERT_LIMIT_DAY`, `ALERT_LIMIT_MONTH`, `COUNTRY_TRAFFIC_LIMIT`, `AMOUNT_NOT_ENOUGH`, `OUT_OF_SERVICE` (suspended for the balance); 429                                                                                                                                                                                                                                 | `SmsQuotaError`          |
| `MOBILE_NUMBER_ILLEGAL`, `NOT_SUPPORTED_COUNTRY`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | `SmsInvalidNumberError`  |
| `BLACK_KEY_CONTROL_LIMIT`, `CUSTOMER_REFUSED`, `SMS_CONTENT_ILLEGAL`, `SMS_SECURITY_INTERCEPTED`, `SMS_TEMPLATE_ILLEGAL`, `TEMPLATE_MISSING_PARAMETERS`, `CONTENT_MISSING_PARAMETERS`, `LENGTH_LIMIT`; another `isv.*` code; another 4xx                                                                                                                                                                                                                                                                                                           | `SmsRejectedError`       |
| `ServiceUnavailable`, `isp.GATEWAY_ERROR`; 502, 503; Alibaba not reached                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | `SmsUnavailableError`    |
| 408, 504; the client's or the call's time limit                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | `SmsTimeoutError`        |
| `SYSTEM_ERROR`, `InternalError`; another `isp.*` code; another code in a 200 answer; another 5xx; an answer without a `BizId` or `MessageId`                                                                                                                                                                                                                                                                                                                                                                                                       | `SmsProviderError`       |

Relied on: [SendSms](https://help.aliyun.com/en/sms/developer-reference/api-dysmsapi-2017-05-25-sendsms)
(`PhoneNumbers` up to 1,000, comma-separated, `[country code][number]`, mainland numbers with or
without `+`/`+86`/`0086`/`86`; `SignName`, `TemplateCode`, `TemplateParam`, `SmsUpExtendCode`,
`OutId`; `Code`, `BizId`), [SendMessageToGlobe](https://help.aliyun.com/en/sms/developer-reference/api-dysmsapi-2018-05-01-sendmessagetoglobe)
(`To` as `[country code][number]`, never the Chinese mainland; `From` up to 11 letters and digits
or 15 digits; `Message`, `Type`, `TaskId`, `ValidityPeriod` in seconds; `ResponseCode`,
`MessageId`, `Segments`), [the endpoints](https://help.aliyun.com/en/sms/developer-reference/api-dysmsapi-2018-05-01-endpoint),
[the API error codes](https://help.aliyun.com/en/sms/developer-reference/api-error-codes),
[the international error codes](https://help.aliyun.com/en/sms/developer-reference/error-codes)
and [the V3 signature](https://www.alibabacloud.com/help/en/sdk/product-overview/v3-request-structure-and-signature)
(the parameters of an RPC API in a form body, its SHA-256 as `x-acs-content-sha256`), read
2026-11-21 and 2026-11-22. The maximum length of `OutId` and the range of `ValidityPeriod` are not
documented; the driver sends them as they are.

For `templateApi`, read 2026-12-19:
[SendMessageWithTemplate](https://www.alibabacloud.com/help/en/sms/developer-reference/api-dysmsapi-2018-05-01-sendmessagewithtemplate)
("only supports sending text messages to the Chinese mainland"; `To` as country code and number,
`From` the signature name of Send to Chinese Mainland > Signatures, `TemplateCode` of Send to
Chinese Mainland > Message Templates, `TemplateParam`, `SmsUpExtendCode`, `ValidityPeriod` and
`ChannelId` without a unit or a meaning; `ResponseCode` `OK`, `ResponseDescription`, `MessageId`,
`Segments`, `To`, `NumberDetail`; the RAM action `dysms:SendMessageWithTemplate`),
[the operations of 2018-05-01](https://www.alibabacloud.com/help/en/sms/developer-reference/api-dysmsapi-2018-05-01-overview)
(`SendMessageWithTemplate` "only to the Chinese mainland", `SendMessageToGlobe` outside it) and
[its endpoints](https://www.alibabacloud.com/help/en/sms/developer-reference/api-dysmsapi-2018-05-01-endpoint)
(`dysmsapi.aliyuncs.com`, `dysmsapi.ap-southeast-1.aliyuncs.com`,
`dysmsapi.ap-southeast-5.aliyuncs.com`, `dysmsapi.eu-central-1.aliyuncs.com`). The pages do not
say which accounts may call the operation, give no limit of calls and no field for a reference;
`ValidityPeriod` and `ChannelId` are not sent.

## Tests

`smsSuite` and the driver's own checks run against a fake of the API on a local HTTP server
(`vitestKit.useHttpServer` of `@leyyo/test`) through `@leyyo/http-fetch`; the fake computes the
signature again on its own. No test reaches the network. `test/acs3-vector.test.ts` keeps the
`Authorization` that Alibaba's own SDK code (`getAuthorization` of `@alicloud/openapi-util` 0.3.3)
gave for a `SendSms` with a form body; `alibabaCloudSigner` must give the same.

`test/live.test.ts` sends real SMS when these are set, and is skipped otherwise; it prints no
value:

```sh
SMS_ALIBABA_ACCESS_KEY_ID=<AccessKey id> \
SMS_ALIBABA_ACCESS_KEY_SECRET=<AccessKey secret> \
SMS_ALIBABA_BASE_URL=https://dysmsapi.ap-southeast-1.aliyuncs.com/ \
SMS_ALIBABA_TEST_TO=<the recipient, E.164, not of the Chinese mainland> \
npx vitest run test/live.test.ts
```

It sends a text (`SendMessageToGlobe`; `SMS_ALIBABA_FROM` as its sender id when set), and a
template (`SendSms`) when `SMS_ALIBABA_SIGN_NAME` and `SMS_ALIBABA_TEST_TEMPLATE_CODE` are set too
(`SMS_ALIBABA_TEST_TEMPLATE_PARAM`: the JSON of its variables).
