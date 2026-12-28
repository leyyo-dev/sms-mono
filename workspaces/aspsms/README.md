<!-- prettier-ignore-start -->
<!-- banner:start -->
```text
 ░███████ ░█████████████  ░███████
░██       ░██   ░██   ░██░██
 ░███████ ░██   ░██   ░██ ░███████
       ░██░██   ░██   ░██       ░██
 ░███████ ░██   ░██   ░██ ░███████

 ░██████  ░███████ ░████████  ░███████ ░█████████████  ░███████
      ░██░██       ░██    ░██░██       ░██   ░██   ░██░██
 ░███████ ░███████ ░██    ░██ ░███████ ░██   ░██   ░██ ░███████
░██   ░██       ░██░███   ░██       ░██░██   ░██   ░██       ░██
 ░█████░██░███████ ░██░█████  ░███████ ░██   ░██   ░██ ░███████
                   ░██
                   ░██
```
<!-- banner:end -->
<!-- prettier-ignore-end -->

🟩 leyyo
🟩 sms
🟩 aspsms
🟩 switzerland
🟩 europe
🟩 http
🟩 experimental

🟦 typescript

🟥 x-be-component
🟥 x-mr-child

Stability: experimental, no stability promise yet.

# @leyyo/sms-aspsms

The [ASPSMS](https://www.aspsms.com) driver of the Leyyo SMS senders: `POST /SendTextSMS` of its
JSON API through `HttpClient` of `@leyyo/http`, without an SDK, the userkey and the password of the
account in the body. It extends `SmsBase` of `@leyyo/sms`, so it has the same `send`, setup, health
check, metrics and errors as every SMS driver. The application attaches an http-client provider
(`@leyyo/http-fetch`, `@leyyo/http-axios`).

```ts
import { FetchProvider } from '@leyyo/http-fetch';
import { SMS_ASPSMS_CONFIG, SmsAspsms } from '@leyyo/sms-aspsms';

FetchProvider.create().client({ timeoutMs: 30_000 }).attach();
SmsAspsms.configure(SMS_ASPSMS_CONFIG); // `main`, SMS_ASPSMS_*
```

| Option          | `SMS_ASPSMS_*`    | Default                   | What it is                                                                                                   |
| --------------- | ----------------- | ------------------------- | ------------------------------------------------------------------------------------------------------------ |
| `userKey`       | `USER_KEY`        | required                  | the userkey of the account, sent as `UserName` in the body                                                   |
| `password`      | `PASSWORD`        | required                  | the API password of the account, sent as `Password` in the body                                              |
| `from`          | `FROM`            | none                      | the sender of the messages that give none; ASPSMS needs a sender                                             |
| `callbackUrl`   | `CALLBACK_URL`    | none                      | where ASPSMS sends the delivery notifications, with `?secret=...` in it                                      |
| `reportSecret`  | `REPORT_SECRET`   | none                      | the secret of the callback address (`?secret=...`), checked by `report`                                      |
| `affiliateId`   | `AFFILIATE_ID`    | none                      | `AffiliateID` of every message, for a partner of ASPSMS                                                      |
| `baseUrl`       | `BASE_URL`        | `https://json.aspsms.com` | the address of the API: a proxy, a test                                                                      |
| `insecure`      | `INSECURE_REASON` | none                      | `{ reason }`: the exception from the transport policy of `@leyyo/core` for an `http://` baseUrl off loopback |
| `callTimeoutMs` | `CALL_TIMEOUT_MS` | 1 minute                  | one send; also the client's limit; `0` for none                                                              |
| `eager`         | `EAGER`           | off                       | open the connection at start, not on its first send; `SMS_EAGER` wins over it                                |

An `http://` `baseUrl` off loopback is refused when the connection is attached, or at start for a
config (`leyyo.core.transport.refused`), not on its first call; `insecure: { reason }`
(`SMS_ASPSMS_INSECURE_REASON`) or the trusted network of the deployment (`TRANSPORT_TRUSTED_HOSTS`)
lets it through; loopback needs neither.

`userKey`, `password` and `baseUrl` are sealed, `password`, `callbackUrl` and `reportSecret` secret.
A missing or empty userkey or password stops the connect (`leyyo.sms.aspsms.missing-credentials`).
The client sends no correlation id, no baggage and no `Authorization`. `connectTimeoutMs` is not
used: opening makes no call.

> Written from the provider's documentation and not tried on a real account yet: send one real
> message before you rely on it.

## How it sends

- **Connect** makes no call. **`ping`** reads the credits of the account (`POST /CheckCredits`),
  which proves the credentials and sends nothing.
- **One request per message**: `Recipients` holds every recipient as `<number>:<transaction id>`,
  the number in E.164 with its `+`, at most 1000 (`SMS_ASPSMS_MAX_RECIPIENTS`).
- **Message ids**: ASPSMS answers no id, so the driver makes a transaction id for every recipient
  (20 hex digits). It is the `messageId` of the recipient's result and of its delivery
  notifications, and ASPSMS's `InquireDeliveryNotifications` takes it.
- **JSON body**: `Originator`, `MessageText`, `DeferredDeliveryTime` (`sendAt` in UTC, without
  milliseconds, `2026-12-28T10:00:00Z`), the three notification addresses, `AffiliateID` and
  `ForceGSM7bit: false`: ASPSMS picks GSM-7 or Unicode from the text. `FlashingSMS` is not sent.
- **Sender**: up to 11 letters and digits, or a phone number, which the account must have unlocked
  first (`SendOriginatorUnlockCode`, `UnlockOriginator`).
- **Refused before the call** (`SmsInvalidError` with the `field`):

  | What                                                                                        | `field`    |
  | ------------------------------------------------------------------------------------------- | ---------- |
  | a `template`: the API has no templates                                                      | `template` |
  | a text of more than 9 parts (1377 GSM-7 characters, 603 Unicode; `SMS_ASPSMS_MAX_PARTS`)    | `text`     |
  | no sender (ASPSMS documents no default one), a short code (not documented as an originator) | `from`     |
  | more than 1000 recipients                                                                   | `to`       |
  | a `validityMs`: a text message has no validity                                              | `validity` |

- **Dropped**: `reference` (the transaction id is the driver's own) and `tags`.
- **Answer**: `{ StatusCode, StatusInfo }`, sent as `text/html`; one status for the whole request.
  `StatusCode` 1 accepts every recipient, any other is an error of the whole send, also in a `200`.
  A single wrong number is not told: its notification says it. The base counts the parts.
- No retries (`docs/design.md`): a send that timed out may have gone.

## Delivery reports

`report` reads the notifications ASPSMS sends to `callbackUrl` (`SMS_ASPSMS_CALLBACK_URL`), given
with every message for delivered, buffered and undelivered alike. ASPSMS signs none, so the address
carries a secret, `https://<host>/<path>?secret=<reportSecret>`, compared in constant time. The
driver appends the tags ASPSMS fills in:

```
TRN=<TRN>&RCPNT=<RCPNT>&DST=<DST>&RSN=<RSN>&DSCTSUTC=<DSCTSUTC>&ID=
```

ASPSMS takes an address of at most 200 characters; a `callbackUrl` too long for that stops the
connect (`leyyo.sms.aspsms.long-callback-url`). Its docs also say it adds the transaction id to the
end of the address, hence the empty `ID` there; it is read when `TRN` is missing.

One report per call: the transaction id as `messageId`, the number as `to` (left out without its
country code), `DSCTSUTC` as `at`. `DST` 0 is `delivered`, 1 (buffered: the network tries for up to
24 hours) `sent`, 2 `failed` with the reason code (`RSN`, e.g. `107` for an absent subscriber) as
its `reason`; any other is `unknown`. A call without a transaction id gives no report.

## Errors

The `StatusCode` of the answer first (also in a `200`), then the status (`classOfStatus` of the
base):

| ASPSMS status code                                                                                                       | Error                    |
| ------------------------------------------------------------------------------------------------------------------------ | ------------------------ |
| `3`, `8` (userkey), `9` (password), `25`, `29`, `30` (originator not authorized), `33`, `34`; 401, 403                   | `SmsAuthenticationError` |
| `20` (no recipient)                                                                                                      | `SmsInvalidNumberError`  |
| `10` (originator), `11`, `17`, `18`, `19` (notification addresses), `22` (send time), `23`, `40` (too long); another 4xx | `SmsRejectedError`       |
| `5` (credits); 429                                                                                                       | `SmsQuotaError`          |
| `2` (connect failed), `24` (temporarily not available); 502, 503; not reached                                            | `SmsUnavailableError`    |
| `6` (time out); 408, 504; the client's or the call's time limit                                                          | `SmsTimeoutError`        |
| `7` (transmission error), another code; 500 and other 5xx; an answer without a `StatusCode`                              | `SmsProviderError`       |

After `2`, `6`, `7`, `24`, a timeout or a 5xx the recipients are `unknown`: the message may have gone.

Relied on: [the JSON API](https://json.aspsms.com) (the calls, the limits, the notification tags), its
`ListAllStatusCodes` call (the codes above) and ASPSMS's article
[Useful Information about Delivery Notifications and Reasoncodes](https://www.aspsms.com/en/Knowledge/Knowledge+-+Useful+Information+about+Delivery+Notifications+and+Reasoncodes/698861/detail.htm)
(the statuses 0, 1 and 2), read 2026-12-28. Not documented: the HTTP statuses, a rate limit, how
far ahead a send may be scheduled, the longest transaction id, the form of `RCPNT` and the zone
suffix of `DSCTSUTC` (read as UTC without one).

## Tests

`smsSuite` and the driver's own checks run against a fake of the JSON API on a local HTTP server
(`vitestKit.useHttpServer` of `@leyyo/test`) through `@leyyo/http-fetch`; no test reaches the
network.

`test/live.test.ts` sends one real SMS when these are set, and is skipped otherwise; it prints no
value:

```sh
SMS_ASPSMS_USER_KEY=<the userkey of the account> \
SMS_ASPSMS_PASSWORD=<the API password of the account> \
SMS_ASPSMS_FROM=<the sender> \
SMS_ASPSMS_TEST_TO=<the recipient, E.164> \
npx vitest run test/live.test.ts
```
