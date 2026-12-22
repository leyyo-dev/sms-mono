<!-- prettier-ignore-start -->
<!-- banner:start -->
```text
 ░███████ ░█████████████  ░███████
░██       ░██   ░██   ░██░██
 ░███████ ░██   ░██   ░██ ░███████
       ░██░██   ░██   ░██       ░██
 ░███████ ░██   ░██   ░██ ░███████

   ░██                                                      ░██
   ░██                                                      ░██
░████████░███████ ░████████  ░███████  ░███████ ░████████░████████
   ░██  ░██    ░██░██    ░██░██    ░██░██    ░██░██    ░██  ░██
   ░██  ░█████████░██    ░██░██       ░█████████░██    ░██  ░██
   ░██  ░██       ░██    ░██░██    ░██░██       ░██    ░██  ░██
    ░████░███████ ░██    ░██ ░███████  ░███████ ░██    ░██   ░████
```
<!-- banner:end -->
<!-- prettier-ignore-end -->

🟩 leyyo
🟩 sms
🟩 tencent
🟩 http
🟩 experimental

🟦 typescript

🟥 x-be-component
🟥 x-mr-child

Stability: experimental, no stability promise yet.

# @leyyo/sms-tencent

The [Tencent Cloud SMS](https://www.tencentcloud.com/products/sms) driver of the Leyyo SMS
senders: `SendSms` of its API 3.0 (2021-01-11) through `HttpClient` of `@leyyo/http`, without the
Tencent Cloud SDK. Every request is signed with TC3-HMAC-SHA256 in the `Authorization` header
(`tencentCloudSigner` of `@leyyo/http-signers`). The application attaches an http-client provider
(`@leyyo/http-fetch`, `@leyyo/http-axios`). It extends `SmsBase` of `@leyyo/sms`, so it has the same `send`, setup, health
check, metrics and errors as every SMS driver.

```ts
import { SMS_TENCENT_CONFIG, SmsTencent } from '@leyyo/sms-tencent';

const sms = SmsTencent.configure(SMS_TENCENT_CONFIG).attach(); // `main`, SMS_TENCENT_*

await sms.send({
  to: '<the recipient, E.164>',
  // An approved template: {1} is "4821", {2} is "5".
  template: { id: '1234567', data: { '1': '4821', '2': '5' } },
});
```

| Option          | `SMS_TENCENT_*`   | Default                           | What it is                                                                                                    |
| --------------- | ----------------- | --------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| `secretId`      | `SECRET_ID`       | required                          | the SecretId of an API key of a CAM user allowed `sms:SendSms`                                                |
| `secretKey`     | `SECRET_KEY`      | required                          | the SecretKey of the API key                                                                                  |
| `region`        | `REGION`          | required                          | `ap-guangzhou`, `ap-beijing`, `ap-nanjing`; international: `ap-singapore`, `eu-frankfurt`                     |
| `smsSdkAppId`   | `SMS_SDK_APP_ID`  | required                          | `SmsSdkAppId`: the SMS application of the console                                                             |
| `signName`      | `SIGN_NAME`       | none                              | `SignName`: the approved signature (its text); required to the Chinese mainland                               |
| `extendCode`    | `EXTEND_CODE`     | none                              | `ExtendCode`, when Tencent opened it for the account                                                          |
| `endpoint`      | `ENDPOINT`        | `https://sms.tencentcloudapi.com` | the API; `SMS_TENCENT_INTL_ENDPOINT` for an international account                                             |
| `insecure`      | `INSECURE_REASON` | none                              | `{ reason }`: the exception from the transport policy of `@leyyo/core` for an `http://` endpoint off loopback |
| `reportSecret`  | `REPORT_SECRET`   | none                              | the secret of the address of the status callbacks (`?secret=`), checked by `report`                           |
| `from`          | `FROM`            | none                              | the sender id (`SenderId`) of the messages abroad that give none                                              |
| `callTimeoutMs` | `CALL_TIMEOUT_MS` | 1 minute                          | one send; also the client's limit; `0` for the provider's own                                                 |
| `eager`         | `EAGER`           | off                               | open the connection at start, not on its first send; `SMS_EAGER` wins over it                                 |

Since 2026-12-02 (common-1660) an `http://` `endpoint` off loopback is refused when the connection is attached, or at start for a config (`leyyo.core.transport.refused`), not on its first call; `insecure: { reason }` (`SMS_TENCENT_INSECURE_REASON`) or the trusted network of the deployment (`TRANSPORT_TRUSTED_HOSTS`) lets it through; loopback needs neither.

`secretId`, `secretKey`, `region`, `smsSdkAppId`, `signName` and `endpoint` are sealed.
`SMS_TENCENT_ENDPOINT` is the Chinese site's address (`sms.tencentcloudapi.com`),
`SMS_TENCENT_INTL_ENDPOINT` the international one's (`sms.intl.tencentcloudapi.com`).
`connectTimeoutMs` is not used: opening makes no call.

## How it sends

- **Connect** makes no call: a key allowed only to send may read nothing else, so a wrong key
  shows at the first send, and `ping` only checks that the connection is open.
- **One call** for all the recipients (at most 200, all of the Chinese mainland or none):
  `PhoneNumberSet` (E.164 with its `+`, as Tencent takes it), `SmsSdkAppId`, `TemplateId`
  (`template.id`), `SignName`, `TemplateParamSet`, `ExtendCode`, `SessionContext` (`reference`),
  `SenderId` (the alphanumeric `from`, to numbers outside the Chinese mainland only).
- **Templates**: Tencent's templates have numbered variables, `{1}`, `{2}`, ...; their values go as
  the list `TemplateParamSet`, in order. So `template.data` has the keys `"1"`, `"2"`, ... without a
  gap; a template without variables has no data.
- **Refused before the call** (`SmsInvalidError` with the `field`):

  | What                                                                                 | `field`               |
  | ------------------------------------------------------------------------------------ | --------------------- |
  | a `text`: Tencent sends approved templates only                                      | `text`                |
  | more than 200 numbers; Chinese mainland numbers together with others                 | `to`                  |
  | a phone number or short code as `from` to numbers abroad (`SenderId` is a sender id) | `from`                |
  | a `data` key that is not `1`, `2`, ... in a row                                      | `template`            |
  | a `sendAt`, a `validityMs`: `SendSms` has neither                                    | `send-at`, `validity` |
  | a `reference` of 512 bytes or more (`SessionContext` is less than 512)               | `reference`           |

- **Dropped**: `tags` (Tencent keeps none); the `from` of a message to the Chinese mainland
  (`SenderId` is for messages abroad; the signature stands for the sender there).
- **Answer**: `SendStatusSet` has a status per number. `Code: "Ok"` took it: its `SerialNo` is the
  recipient's `messageId` (the first one the message's), its `Fee` the parts billed
  (`segments`). Another `Code` refused it: a refused result with the code as `reason`. When every
  number is refused, the class of the first code is thrown (a daily limit is `SmsQuotaError`, an
  unapproved signature `SmsAuthenticationError`).
- No retries (`docs/design.md`); the signal of the send aborts the request. Tencent answers 200
  also for an error of the whole call (`Response.Error`); its code is read the same way under an
  error status.

## Delivery reports

`report` reads the status callback of Tencent Cloud SMS ("SMS Sending Status Notification"): a
`POST` with a JSON array, at most 100 entries, which may be of several sends. Tencent documents no
signature of the callback (it gives the addresses it calls from only on request), so the secret
of the address is the check: set the callback address of the SMS application with
`?secret=<reportSecret>` (`SMS_TENCENT_REPORT_SECRET`); another secret or none is refused
(`SmsReportSignatureError`).

| Field of an entry                                   | In the report                                                                  |
| --------------------------------------------------- | ------------------------------------------------------------------------------ |
| `sid`                                               | `messageId` (the `SerialNo` of the send); an entry without one gives no report |
| `nationcode`, `mobile`                              | `to`: `+{nationcode}{mobile}`, when both are digits                            |
| `report_status`                                     | `providerStatus`; `SUCCESS` is `delivered`, `FAIL` `failed`, another `unknown` |
| `errmsg`                                            | `reason` of an entry that is not delivered (`DELIVRD` on a delivered one)      |
| `user_receive_time`                                 | not read: its time zone is not documented, so the report has no `at`           |
| `description`, `ext`, `sub_error`, `sub_error_desc` | not read (`ext` is the `SessionContext` of the send, the `reference`)          |

Tencent expects the answer `{"result":0,"errmsg":"OK"}`; a route answers it itself. It posts a
callback again up to 2 times when the call fails.

## Errors

`Error.Code` of the answer (or the `Code` of every number) exactly, then its family (the part
before the first `.`), then the status (`classOfStatus` of the base):

| Code                                                                                                                                                                                                                                                                                          | Error                    |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------ |
| `AuthFailure.*`, `UnauthorizedOperation.*` (an application of another account, an IP not allowed, suspended for arrears), `OperationDenied.*`, `FailedOperation.SignatureIncorrectOrUnapproved`, `InvalidParameterValue.SdkAppIdNotExist`, `UnsupportedOperation.UnsupportedRegion`; 401, 403 | `SmsAuthenticationError` |
| `RequestLimitExceeded`, `LimitExceeded.*` (daily, hourly, 30-second, per-number and per-country limits), `FailedOperation.InsufficientBalanceInSmsPackage`; 429                                                                                                                               | `SmsQuotaError`          |
| `InvalidParameterValue.IncorrectPhoneNumber`, `LimitExceeded.AppCountryOrRegionInBlacklist` (a country the application may not send to)                                                                                                                                                       | `SmsInvalidNumberError`  |
| `FailedOperation.*` (an opted-out number, sensitive words, a template that is not approved or does not match), `InvalidParameter*.*`, `MissingParameter.*`, `UnknownParameter.*`, `UnsupportedOperation.*`; another 4xx                                                                       | `SmsRejectedError`       |
| `ResourceUnavailable.*`, `ResourceInsufficient.*`, `InternalError.SendAndRecvFail`; 502, 503; Tencent not reached                                                                                                                                                                             | `SmsUnavailableError`    |
| `InternalError.Timeout`; 408, 504; the client's or the call's time limit                                                                                                                                                                                                                      | `SmsTimeoutError`        |
| `InternalError.*`, another code; another 5xx; a number without a status in the answer                                                                                                                                                                                                         | `SmsProviderError`       |

Relied on: [SendSms](https://www.tencentcloud.com/document/api/382/40536) (international site:
`sms.intl.tencentcloudapi.com`, `ap-singapore` and `eu-frankfurt`; `PhoneNumberSet` E.164 up to
200, all Chinese mainland or all global; `SmsSdkAppId`, `TemplateId`, `SignName`,
`TemplateParamSet` as many as the template's variables, `ExtendCode`, `SessionContext` under 512
bytes, `SenderId`; `SendStatusSet` with `SerialNo`, `PhoneNumber`, `Fee`, `Code` `Ok`; the error
codes), [SendSms on the Chinese site](https://cloud.tencent.com/document/api/382/55981)
(`sms.tencentcloudapi.com`; `SignName` required to the Chinese mainland),
[the regions](https://cloud.tencent.com/document/api/382/52071) and
[the body templates](https://www.tencentcloud.com/document/product/382/40659) (variables `{1}`,
`{2}`, ... numbered in a row), read 2026-11-21; the SDK's models (`sms_models.d.ts` of
`tencentcloud-sdk-nodejs-sms` 4.1.306).

For the delivery reports, read 2026-12-19:
[SMS Sending Status Notification](https://www.tencentcloud.com/document/api/382/43547)
(`POST` to the callback address with a JSON array; `user_receive_time`, `nationcode`, `mobile`,
`report_status` `SUCCESS` or `FAIL`, `errmsg`, `description`, `sid` "corresponding to the SerialNo
returned by the sending API", `ext`, `sub_error`, `sub_error_desc`; the answer `result` 0 and
`errmsg`; up to 100 entries per call, 2 more tries after a failed one). The page names no
signature, header or token of the callback, no content type, no time zone of `user_receive_time`,
and says to ask SMS Helper for the list of the addresses the international callbacks come from.

## Tests

`smsSuite` and the driver's own checks run against a fake of the API on a local HTTP server
(`vitestKit.useHttpServer` of `@leyyo/test`) through `@leyyo/http-fetch` and `endpoint`; the fake
computes the TC3 signature again on its own. `test/tc3-vector.test.ts` keeps the `Authorization`
that the SDK's `Sign.sign3` (`tencentcloud-sdk-nodejs-common` 4.1.220) gave for a fixed request,
key and time; `tencentCloudSigner` must give the same. No test
reaches the network.

`test/live.test.ts` sends one real SMS when these are set, and is skipped otherwise; it prints no
value:

```sh
SMS_TENCENT_SECRET_ID=<SecretId> \
SMS_TENCENT_SECRET_KEY=<SecretKey> \
SMS_TENCENT_REGION=<ap-singapore, ap-guangzhou, ...> \
SMS_TENCENT_SMS_SDK_APP_ID=<SmsSdkAppId> \
SMS_TENCENT_TEST_TEMPLATE_ID=<an approved template> \
SMS_TENCENT_TEST_TO=<the recipient, E.164> \
npx vitest run test/live.test.ts
```

`SMS_TENCENT_TEST_TEMPLATE_PARAMS` gives the values of `{1}`, `{2}`, ... (comma-separated),
`SMS_TENCENT_SIGN_NAME` the signature (required to the Chinese mainland),
`SMS_TENCENT_ENDPOINT=https://sms.intl.tencentcloudapi.com` an international account.
