<!-- prettier-ignore-start -->
<!-- banner:start -->
```text
 ░███████ ░█████████████  ░███████  ░███████  ░███████ ░█████████████  ░███████
░██       ░██   ░██   ░██░██░██████░██    ░██░██       ░██   ░██   ░██░██
 ░███████ ░██   ░██   ░██ ░███████ ░█████████ ░███████ ░██   ░██   ░██ ░███████
       ░██░██   ░██   ░██       ░██░██              ░██░██   ░██   ░██       ░██
 ░███████ ░██   ░██   ░██ ░███████  ░███████  ░███████ ░██   ░██   ░██ ░███████
```
<!-- banner:end -->
<!-- prettier-ignore-end -->

🟩 leyyo
🟩 sms
🟩 esms
🟩 vietnam
🟩 asia
🟩 http
🟩 experimental

🟦 typescript

🟥 x-be-component
🟥 x-mr-child

Stability: experimental, no stability promise yet.

# @leyyo/sms-esms

The [eSMS](https://esms.vn) (Vietnam) driver of the Leyyo SMS senders: its customer care SMS API
(`POST https://rest.esms.vn/MainService.svc/json/SendMultipleMessage_V4_post_json/`) through
`HttpClient` of `@leyyo/http`, without an SDK, the API key and the secret key in the JSON body. It
extends `SmsBase` of `@leyyo/sms`, so it has the same `send`, setup, health check, metrics and
errors as every SMS driver. The application attaches an http-client provider
(`@leyyo/http-fetch`, `@leyyo/http-axios`).

```ts
import { FetchProvider } from '@leyyo/http-fetch';
import { SMS_ESMS_CONFIG, SmsEsms } from '@leyyo/sms-esms';

FetchProvider.create().client({ timeoutMs: 30_000 }).attach();
SmsEsms.configure(SMS_ESMS_CONFIG); // `main`, SMS_ESMS_*
```

| Option          | `SMS_ESMS_*`      | Default                | What it is                                                                                                   |
| --------------- | ----------------- | ---------------------- | ------------------------------------------------------------------------------------------------------------ |
| `apiKey`        | `API_KEY`         | required               | `ApiKey` of the account                                                                                      |
| `secretKey`     | `SECRET_KEY`      | required               | `SecretKey` of the account                                                                                   |
| `from`          | `FROM`            | none                   | the brand name of the messages that give none; eSMS requires one, registered for the account                 |
| `callbackUrl`   | `CALLBACK_URL`    | none                   | `CallbackUrl`: where eSMS sends the status of every message (`GET`); no status callbacks without it          |
| `sandbox`       | `SANDBOX`         | off                    | `Sandbox`: eSMS checks the request but neither sends nor charges it                                          |
| `baseUrl`       | `BASE_URL`        | `https://rest.esms.vn` | the address of the API (a proxy, a test)                                                                     |
| `reportSecret`  | `REPORT_SECRET`   | none                   | the secret of the callback address (`?secret=`), checked by `report`                                         |
| `insecure`      | `INSECURE_REASON` | none                   | `{ reason }`: the exception from the transport policy of `@leyyo/core` for an `http://` baseUrl off loopback |
| `callTimeoutMs` | `CALL_TIMEOUT_MS` | 1 minute               | one send; also the client's limit; `0` for none                                                              |
| `eager`         | `EAGER`           | off                    | open the connection at start, not on its first send; `SMS_EAGER` wins over it                                |

An `http://` `baseUrl` off loopback is refused when the connection is attached, or at start for a
config (`leyyo.core.transport.refused`), not on its first call; `insecure: { reason }`
(`SMS_ESMS_INSECURE_REASON`) or the trusted network of the deployment
(`TRANSPORT_TRUSTED_HOSTS`) lets it through; loopback needs neither.

`apiKey`, `secretKey` and `baseUrl` are sealed, `secretKey` and `reportSecret` secret. An empty
key stops the connect (`leyyo.sms.esms.missing-credentials`). The client sends no correlation id,
no baggage and no `Authorization` header. `connectTimeoutMs` is not used: opening makes no call.

## How it sends

- **Connect** makes no call. **`ping`** reads the balance (`POST
MainService.svc/json/GetBalance_json` with the keys), which costs nothing; `CodeResponse` other
  than `100` fails it with the class of the code.
- **One request per recipient** (`deliverEach`, 4 at a time): the API takes one `Phone` per
  request and answers its `SMSID`, the recipient's `messageId`.
- **Body** (JSON, every value a string): `ApiKey`, `SecretKey`, `Content` (the text), `Phone`,
  `Brandname` (the sender), `SmsType` `2` (customer care and OTP, the type eSMS recommends),
  `IsUnicode` (`1` for a text that is not GSM-7, else `0`), `Sandbox` (`1` with `sandbox`),
  `SendDate` and `CallbackUrl` (`callbackUrl`).
- **Number**: a Vietnamese number (`+84…`) in its national form (`0…`), as eSMS's samples give
  it; any other without its `+` (eSMS documents only Vietnamese numbers).
- **Scheduled**: `sendAt` is `SendDate`, `yyyy-mm-dd hh:MM:ss` on Vietnam's clock (UTC+7); eSMS
  names no time zone, so the driver takes the one of its platform.
- **Text**: a customer care message must match a template registered with eSMS for the brand
  name (else code `146`); the driver sends the text as it is.
- **Refused before the call** (`SmsInvalidError` with the `field`):

  | What                                                     | `field`    |
  | -------------------------------------------------------- | ---------- |
  | no sender, or a phone number or short code as the sender | `from`     |
  | a `template`: the API has no template ids                | `template` |
  | a `validityMs`: the request has no validity              | `validity` |

- **Dropped**: `reference` and `tags`. `RequestId` would carry a reference, but eSMS refuses a
  second request with the same one for 24 hours (`124`), so it cannot go to every recipient;
  `campaignid` is a campaign name, not tags.
- **Answer**: `CodeResult` `100` with the `SMSID`; `100` means only that eSMS took the request.
  Any other code, or `100` without an `SMSID`, fails (see "Errors").
- No retries (`docs/design.md`).

## Delivery reports

`report` reads the callbacks eSMS sends to `CallbackUrl`: an HTTP `GET` with `SMSID`,
`SendStatus`, `SendSuccess`, `SendFailed`, `TypeId` and `phonenumber` in the query (a form body
is read too). eSMS signs no callback, so the address carries a secret: give
`?secret=<reportSecret>` in `callbackUrl` (`SMS_ESMS_REPORT_SECRET`). eSMS tries a callback up to
5 times.

| `SendStatus`                                     | Status                                                                                              |
| ------------------------------------------------ | --------------------------------------------------------------------------------------------------- |
| `1` pending approval, `2` waiting to send        | `queued`                                                                                            |
| `4` rejected                                     | `rejected`                                                                                          |
| `5` sent                                         | `delivered` when `SendSuccess` counts the number, `failed` when only `SendFailed` does, else `sent` |
| `7` sent to the operator, waiting for its report | `sent`                                                                                              |
| another                                          | `unknown`                                                                                           |

A failure has its `SendStatus` as the `reason`. `phonenumber` in the national form (`0…`) is
read as a Vietnamese number. Callbacks of Zalo or Viber messages (`TypeId` other than `1` or `2`)
give no report. The callback has no time.

## Errors

The code of the answer (`CodeResult`, also inside a `200`) first, then the status (`classOfStatus`
of the base):

| eSMS answer                                                                                                                                                     | Error                    |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------ |
| `101` wrong ApiKey or SecretKey, `140` IP not on the allowlist; 401, 403                                                                                        | `SmsAuthenticationError` |
| `103` not enough balance, `160` over the TPS; 429                                                                                                               | `SmsQuotaError`          |
| `108` a number in a wrong format                                                                                                                                | `SmsInvalidNumberError`  |
| `99` a blocked number, `102`, `104` unknown brand name, `105`, `110`, `118`, `120`, `124`, `146` wrong template, `177`, `199`, `210`, `300`, `301`; another 4xx | `SmsRejectedError`       |
| 502, 503; not reached                                                                                                                                           | `SmsUnavailableError`    |
| 408, 504; the client's or the call's time limit                                                                                                                 | `SmsTimeoutError`        |
| another code; another 5xx; `100` without an `SMSID`; an answer without a code (`{"error":"Invalid request"}`)                                                   | `SmsProviderError`       |

The code is the `reason` of the error, and of a refused recipient.

Relied on: [Send OTP/Customer care message](https://developers.esms.vn/en/esms-api/send-sms-api/send-otp-customer-care-message.md)
and its [Vietnamese page](https://developers.esms.vn/esms-api/ham-gui-tin/tin-nhan-sms-otp-cskh.md)
(the address, every field, one number per request, `SendDate`, the answers),
[Get balance](https://developers.esms.vn/en/esms-api/retrive-and-register-functions/get-balance.md),
[Callback Url](https://developers.esms.vn/en/esms-api/callback-url.md) (a `GET`, its parameters
and `SendStatus` values, 5 tries) and the
[table of error codes](https://developers.esms.vn/en/esms-api/table-of-error-codes.md), read
2026-12-18.

## Tests

`smsSuite` and the driver's own checks run against a fake of the API on a local HTTP server
(`vitestKit.useHttpServer` of `@leyyo/test`) through `@leyyo/http-fetch`; no test reaches the
network.

`test/live.test.ts` sends one real SMS when these are set, and is skipped otherwise; it prints no
value:

```sh
SMS_ESMS_API_KEY=<the API key> \
SMS_ESMS_SECRET_KEY=<the secret key> \
SMS_ESMS_FROM=<a registered brand name> \
SMS_ESMS_TEST_TO=<the recipient, E.164> \
npx vitest run test/live.test.ts
```

`SMS_ESMS_TEST_TEXT` sets the text (it must match a template of the brand name);
`SMS_ESMS_SANDBOX=true` checks the request without sending it.
