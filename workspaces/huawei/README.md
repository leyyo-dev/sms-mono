<!-- prettier-ignore-start -->
<!-- banner:start -->
```text
 ░███████ ░█████████████  ░███████
░██       ░██   ░██   ░██░██
 ░███████ ░██   ░██   ░██ ░███████
       ░██░██   ░██   ░██       ░██
 ░███████ ░██   ░██   ░██ ░███████

░██                                                     ░██
░██
░████████ ░██    ░██ ░██████ ░██    ░██    ░██ ░███████ ░██
░██    ░██░██    ░██      ░██░██    ░██    ░██░██    ░██░██
░██    ░██░██    ░██ ░███████ ░██  ░████  ░██ ░█████████░██
░██    ░██░██   ░███░██   ░██  ░██░██ ░██░██  ░██       ░██
░██    ░██ ░█████░██ ░█████░██  ░███   ░███    ░███████ ░██
```
<!-- banner:end -->
<!-- prettier-ignore-end -->

🟩 leyyo
🟩 sms
🟩 huawei
🟩 msgsms
🟩 http
🟩 experimental

🟦 typescript

🟥 x-be-component
🟥 x-mr-child

Stability: experimental, no stability promise yet.

# @leyyo/sms-huawei

The [Huawei Cloud Message & SMS](https://www.huaweicloud.com/intl/en-us/product/msgsms.html)
(MSGSMS) driver of the Leyyo SMS senders: `batchSendSms` through `HttpClient` of `@leyyo/http`,
without an SDK (Huawei's Node SDK of MSGSMS has no send operation). The App Key and App Secret of
the SMS application go as X-WSSE in the `Authorization` and `X-WSSE` headers (`huaweiWsseSigner`
of `@leyyo/http-signers`). The application attaches an http-client provider (`@leyyo/http-fetch`,
`@leyyo/http-axios`). It extends `SmsBase` of `@leyyo/sms`, so it has the same `send`, setup,
health check, metrics and errors as every SMS driver.

```ts
import { SMS_HUAWEI_CONFIG, SmsHuawei } from '@leyyo/sms-huawei';

const sms = SmsHuawei.configure(SMS_HUAWEI_CONFIG).attach(); // `main`, SMS_HUAWEI_*

await sms.send({
  to: '<the recipient, E.164>',
  // An approved template: ${1} is "4821", ${2} is "5".
  template: { id: '<the template id>', data: { '1': '4821', '2': '5' } },
});
```

| Option           | `SMS_HUAWEI_*`    | Default  | What it is                                                                                                   |
| ---------------- | ----------------- | -------- | ------------------------------------------------------------------------------------------------------------ |
| `appKey`         | `APP_KEY`         | required | the App Key of the SMS application                                                                           |
| `appSecret`      | `APP_SECRET`      | required | the App Secret of the application                                                                            |
| `baseUrl`        | `BASE_URL`        | required | the application's access address, as the console shows it                                                    |
| `insecure`       | `INSECURE_REASON` | none     | `{ reason }`: the exception from the transport policy of `@leyyo/core` for an `http://` baseUrl off loopback |
| `channel`        | `CHANNEL`         | required | `from`: the channel number of the signature (`csms12345678`, `isms...`)                                      |
| `signature`      | `SIGNATURE`       | none     | `signature`: the signature name of a general template (Chinese mainland only)                                |
| `statusCallback` | `STATUS_CALLBACK` | none     | `statusCallback`: the address Huawei posts the status reports to                                             |
| `callTimeoutMs`  | `CALL_TIMEOUT_MS` | 1 minute | one send; also the client's limit; `0` for the provider's own                                                |
| `eager`          | `EAGER`           | off      | open the connection at start, not on its first send; `SMS_EAGER` wins over it                                |

Since 2026-12-02 (common-1660) an `http://` `baseUrl` off loopback is refused when the connection is attached, or at start for a config (`leyyo.core.transport.refused`), not on its first call; `insecure: { reason }` (`SMS_HUAWEI_INSECURE_REASON`) or the trusted network of the deployment (`TRANSPORT_TRUSTED_HOSTS`) lets it through; loopback needs neither.

`appKey`, `appSecret`, `baseUrl`, `channel` and `signature` are sealed. The package exports
`SMS_HUAWEI_SINGAPORE_BASE_URL` (`smsapi.ap-southeast-1.myhuaweicloud.com:443`, international
accounts) and `SMS_HUAWEI_BEIJING_BASE_URL` (`smsapi.cn-north-4.myhuaweicloud.com:443`, the Chinese
site). `connectTimeoutMs` is not used: opening makes no call. `from` is not used either: the
channel number is no sender id of the base (at most 11 characters), so it is `channel`.

## How it sends

- **Connect** makes no call: MSGSMS has no call every application may make, so a wrong key shows
  at the first send, and `ping` only checks that the connection is open.
- **Authentication**: `Authorization: WSSE realm="SDP",profile="UsernameToken",type="Appkey"` and
  `X-WSSE: UsernameToken Username="<App Key>",PasswordDigest="...",Nonce="...",Created="..."`,
  fresh for every request. `PasswordDigest` is the base64 of the raw SHA-256 of nonce, created
  (UTC, `YYYY-MM-DDTHH:MM:SSZ`) and App Secret; Huawei's samples disagree on that form
  (`docs/design.md` decision 15), and the live test settles it.
- **One call** for all the recipients (at most 500): `POST /sms/batchSendSms/v1` with a form body,
  `from` (`channel`), `to` (E.164 with its `+`, comma-separated), `templateId` (`template.id`),
  `templateParas` (a JSON list), `statusCallback`, `signature`, `extend` (`reference`).
- **Templates**: Huawei's templates have numbered variables, `${1}`, `${2}`, ...; their values go
  as the list `templateParas`, in order. So `template.data` has the keys `"1"`, `"2"`, ... without
  a gap; a template without variables has no data.
- **Refused before the call** (`SmsInvalidError` with the `field`):

  | What                                                               | `field`               |
  | ------------------------------------------------------------------ | --------------------- |
  | a `text`: MSGSMS sends approved templates only                     | `text`                |
  | a `from`: the sender is the connection's `channel`                 | `from`                |
  | more than 500 numbers                                              | `to`                  |
  | a `data` key that is not `1`, `2`, ... in a row                    | `template`            |
  | a `sendAt`, a `validityMs`: `batchSendSms` has neither             | `send-at`, `validity` |
  | a `reference` longer than 128 characters, or with spaces, `{`, `}` | `reference`           |

- **Dropped**: `tags` (Huawei keeps none).
- **Answer**: `result` has a status per number. `000000` took it: its `smsMsgId` is the
  recipient's `messageId` (the first one the message's). Another status refused it: a refused
  result with the status as `reason`. When every number is refused, the class of the first status
  is thrown.
- No retries (`docs/design.md`); the signal of the send aborts the request.

## Delivery reports

`report` reads the status reports pushed to `statusCallback` (a form body), checked by the secret of
its address: set `statusCallback` with `?secret=<reportSecret>` (`SMS_HUAWEI_REPORT_SECRET`), since
Huawei pushes reports unauthenticated unless AK/SK pushing is set up. `DELIVRD` is `delivered`,
`ACCEPTD` `sent`, `EXPIRED` `expired`, `REJECTD`, `MILIMIT`, `LIMIT`, `KEYWORD` and `BLACK`
`rejected`, `UNKNOWN` `unknown`, any other code `failed` with `orgCode` (or the code) as the
reason; `updateTime` (UTC) is the time.

## Errors

The `code` of an error answer (for `E000510`, the status of the first number), then the status
(`classOfStatus` of the base):

| Code                                                                                                                                                                                 | Error                    |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------ |
| `E000001` to `E000008`, `E000020` to `E000026` (the headers), `E000101` to `E000112` (the App Key, the digest, `Created` out of its window), `E000620` (an IP not allowed); 401, 403 | `SmsAuthenticationError` |
| `E000623` (the daily or monthly limit), `E000630` (the limit of a country); a number's `E200015`, `E200048`; 429                                                                     | `SmsQuotaError`          |
| a number's `E200028` to `E200033`, `E200041` (the template, its variables, a duplicate number), another status of every number; another 4xx                                          | `SmsRejectedError`       |
| 502, 503; Huawei not reached                                                                                                                                                         | `SmsUnavailableError`    |
| 408, 504; the client's or the call's time limit                                                                                                                                      | `SmsTimeoutError`        |
| another 5xx; another code of a 200 answer; a number without a status in the answer                                                                                                   | `SmsProviderError`       |

MSGSMS has no code of a malformed number of its own, so `SmsInvalidNumberError` is never thrown (sms-t133, sms-t134).

Relied on: [the SMS sending API](https://support.huaweicloud.com/intl/en-us/api-msgsms/sms_05_0001.html)
(`batchSendSms`, the form body, up to 500 numbers, `templateParas`, `extend` up to 128 characters
without spaces or braces, `result` with `originTo`, `smsMsgId`, `status`),
[X-WSSE](https://support.huaweicloud.com/intl/en-us/api-msgsms/sms_05_0046.html),
[the error codes](https://support.huaweicloud.com/intl/en-us/api-msgsms/sms_05_0050.html) and the
code samples of the developer guide (Java `sms_04_0002`, Node.js `sms_04_0008`, Python
`sms_04_0004`), read 2026-11-22.

## Tests

`smsSuite` and the driver's own checks run against a fake of the API on a local HTTP server
(`vitestKit.useHttpServer` of `@leyyo/test`) through `@leyyo/http-fetch`; the fake computes the
X-WSSE digest again on its own, as Huawei's Java and Node.js samples do. No test reaches the
network.

`test/live.test.ts` sends one real SMS when these are set, and is skipped otherwise; it prints no
value. It is also the check of the `PasswordDigest` form: `E000105` (invalid digest) means Huawei
wants the hex form.

```sh
SMS_HUAWEI_APP_KEY=<App Key> \
SMS_HUAWEI_APP_SECRET=<App Secret> \
SMS_HUAWEI_BASE_URL=<the access address> \
SMS_HUAWEI_CHANNEL=<the channel number> \
SMS_HUAWEI_TEST_TEMPLATE_ID=<an approved template> \
SMS_HUAWEI_TEST_TO=<the recipient, E.164> \
npx vitest run test/live.test.ts
```

`SMS_HUAWEI_TEST_TEMPLATE_PARAMS` gives the values of `${1}`, `${2}`, ... (comma-separated).
