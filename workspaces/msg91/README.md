<!-- prettier-ignore-start -->
<!-- banner:start -->
```text
 ░███████ ░█████████████  ░███████
░██       ░██   ░██   ░██░██
 ░███████ ░██   ░██   ░██ ░███████
       ░██░██   ░██   ░██       ░██
 ░███████ ░██   ░██   ░██ ░███████

                                    ░██████   ░██
                                   ░██   ░██░████
░█████████████  ░███████  ░████████░██   ░██  ░██
░██   ░██   ░██░██       ░██    ░██ ░███████  ░██
░██   ░██   ░██ ░███████ ░██    ░██      ░██  ░██
░██   ░██   ░██       ░██░██   ░███░██   ░██  ░██
░██   ░██   ░██ ░███████  ░█████░██ ░██████ ░██████
                                ░██
                          ░███████
```
<!-- banner:end -->
<!-- prettier-ignore-end -->

🟩 leyyo
🟩 sms
🟩 msg91
🟩 india
🟩 http
🟩 experimental

🟦 typescript

🟥 x-be-component
🟥 x-mr-child

Stability: experimental, no stability promise yet.

# @leyyo/sms-msg91

The [MSG91](https://msg91.com) driver of the Leyyo SMS senders: `POST /api/v5/flow` of its Flow
API (Send SMS) through `HttpClient` of `@leyyo/http`, the auth key in the `authkey` header. It
extends `SmsBase` of `@leyyo/sms`, so it has the same `send`, setup, health check, metrics and
errors as every SMS driver. The application attaches an http-client provider
(`@leyyo/http-fetch`, `@leyyo/http-axios`).

The Flow API sends templates kept at MSG91 (in India, templates approved on the DLT platform and
mapped to an MSG91 template id); it takes no free text. A message gives `template` instead of
`text`:

```ts
import { FetchProvider } from '@leyyo/http-fetch';
import { smses } from '@leyyo/sms';
import { SMS_MSG91_CONFIG, SmsMsg91 } from '@leyyo/sms-msg91';

FetchProvider.create().client({ timeoutMs: 30_000 }).attach();
SmsMsg91.configure(SMS_MSG91_CONFIG); // `main`, SMS_MSG91_*

await smses.get().send({
  to: '+12025550142',
  template: { id: '<the MSG91 template id>', data: { branch: 'Kadıköy' } },
});
```

| Option          | `SMS_MSG91_*`     | Default                     | What it is                                                                                                   |
| --------------- | ----------------- | --------------------------- | ------------------------------------------------------------------------------------------------------------ |
| `authKey`       | `AUTH_KEY`        | required                    | the auth key of the account (API section of the panel), allowed to send SMS                                  |
| `baseUrl`       | `BASE_URL`        | `https://control.msg91.com` | the address of the API (a proxy, a test)                                                                     |
| `insecure`      | `INSECURE_REASON` | none                        | `{ reason }`: the exception from the transport policy of `@leyyo/core` for an `http://` baseUrl off loopback |
| `from`          | `FROM`            | the template's sender       | the sender id of the messages that give none                                                                 |
| `reportSecret`  | `REPORT_SECRET`   | none                        | the secret of the address of the delivery reports (`?secret=`)                                               |
| `callTimeoutMs` | `CALL_TIMEOUT_MS` | 1 minute                    | one send; also the client's limit; `0` for none                                                              |
| `eager`         | `EAGER`           | off                         | open the connection at start, not on its first send; `SMS_EAGER` wins over it                                |

An `http://` `baseUrl` off loopback is refused when the connection is attached, or at start for a
config (`leyyo.core.transport.refused`); `insecure: { reason }` (`SMS_MSG91_INSECURE_REASON`) or
the trusted network of the deployment (`TRANSPORT_TRUSTED_HOSTS`) lets it through; loopback needs
neither.

`authKey` and `baseUrl` are sealed, `authKey` and `reportSecret` secret. An empty auth key stops
the connect (`leyyo.sms.msg91.missing-auth-key`). The client sends no correlation id, no baggage
and no `Authorization` header. `connectTimeoutMs` is not used: opening makes no call, nor does
`ping` (it only checks that the connection is open; the API has no free call in its docs).

## How it sends

- **One request per message**: `template_id` and one entry of `recipients` per recipient, its
  number in `mobiles` (E.164 without `+`) next to the values of the template's variables
  (`template.data`, by name; the names are case sensitive and must match the template's).
- **Body**: `template_id`, `sender` (`from` without `+`, when there is one; else the template's
  own sender), `schtime` (`sendAt` on the wall clock of India, UTC+05:30, as
  `YYYY-MM-DD HH:MM:SS`), `CRQID` (`reference`), `realTimeResponse: "1"` (errors in the answer of
  the call), `recipients`.
- **Refused before the call** (`SmsInvalidError` with the `field`):

  | What                                                         | `field`    |
  | ------------------------------------------------------------ | ---------- |
  | a `text`: the Flow API sends templates only                  | `text`     |
  | a template variable named `mobiles` (the recipient's number) | `template` |
  | a `validityMs`: the API has no validity                      | `validity` |
  | a `sendAt` more than three weeks ahead (MSG91's code 606)    | `send-at`  |

- **Dropped**: `tags` (the API keeps none), and a `reference` that is no `CRQID` (letters,
  digits, `_`, `.`, `-`, at most 80); MSG91 returns `CRQID` in its reports.
- **Answer**: `{ "type": "success", "message": "<request id>" }`; the request id is the message's
  `messageId`. The answer has no result per recipient, so every recipient is accepted; an
  operator's refusal comes later in the delivery reports. An answer that is neither success nor
  error fails with `SmsProviderError`.
- **Parts**: the text is MSG91's, so no `segments` are counted.
- **No plain-text route**: MSG91's current docs list only the Flow API for SMS; the older
  plain-text API (`/api/sendhttp.php`, `/api/v2/sendsms`) is not in them and is not used.
- No retries (`docs/design.md`).

## Delivery reports

`report` reads the SMS "Webhook (New)" of the MSG91 panel (SMS, Webhook (New), event
`On Report Received`): JSON, one object per recipient (a list of them is read too). Give the
callback URL with `?secret=<reportSecret>` (`SMS_MSG91_REPORT_SECRET`), since MSG91 signs no
report. The `messageId` is `requestId` (the request id of a send), `to` is `telNum`; `status` `0`
is `sent`, `1` `delivered`, `2` `failed`, `9` (NDNC), `16`, `25`, `17` (blocked number) and `20`
(blocked country code) `rejected`, any other `unknown`. The reason is `failureReason`, else
`upperCaseEventName`, else the code. `deliveryTime` is the time when it carries its zone
(`2026-03-19T16:58:07+05:30`); without one it is left out. MSG91 sends no report while a message
is pending, only its final status. The older delivery report (form `data=[...]`) is not read.

## Errors

The `code` of an error answer first (in a `200` with `"type": "error"` or another status), then
the status (`classOfStatus` of the base); an error in a `200` without a code is
`SmsRejectedError`:

| MSG91 code                                                                                                               | Error                    |
| ------------------------------------------------------------------------------------------------------------------------ | ------------------------ |
| `104`, `105`, `201`, `203`, `204`, `207`, `208`, `209`, `210`, `303`, `401`, `403`, `418`, `421`, `602`, `603`; 401, 403 | `SmsAuthenticationError` |
| `101`, `202`, `604`                                                                                                      | `SmsInvalidNumberError`  |
| `102`, `211`, `307`, `308`, `309`, `310`, `311`, `400`, `402`, `407`, `606`, `607`, `608`; another 4xx                   | `SmsRejectedError`       |
| `301`, `302`; 429                                                                                                        | `SmsQuotaError`          |
| `306`; 502, 503; not reached                                                                                             | `SmsUnavailableError`    |
| 408, 504; the client's or the call's time limit                                                                          | `SmsTimeoutError`        |
| `506`, `601`; another 5xx; an answer without a request id                                                                | `SmsProviderError`       |

Relied on, read 2026-12-18:
[Send SMS](https://docs.msg91.com/sms/send-sms) (its OpenAPI file
`https://docs.msg91.com/sms/send-sms.openapi.yml`: endpoint, `authkey` header, `template_id`,
`short_url`, `realTimeResponse`, `schtime`, `recipients`, the success answer),
[the older Flow page](https://control.msg91.com/apidoc/textsms/send-sms-flow.php) (`sender`,
the error answer `{ "type": "error", "message": ... }`),
[API failure reasons](https://msg91.com/help/what-are-the-reason-for-error-codes-received-under-the-api-failed)
(the codes),
[SMS delivery reports via Webhook (New)](https://msg91.com/help/webhook-new/how-to-receive-sms-delivery-reports-via-webhook-new)
(the report's fields and status codes),
[Custom metadata parameters](https://msg91.com/help/text-sms/custom-metadata-parameters-for-tracking-sms-requests)
(`CRQID`) and [SMS Logs](https://docs.msg91.com/sms/sms-logs) (`requestId` of a send). The docs
give no time zone for `schtime`, no limit of recipients per call and no field that carries the
code of an error answer; the driver reads a `code` when the answer has one.

## Tests

`smsSuite` and the driver's own checks run against a fake of the Flow API on a local HTTP server
(`vitestKit.useHttpServer` of `@leyyo/test`) through `@leyyo/http-fetch`; no test reaches the
network.

`test/live.test.ts` sends one real SMS when these are set, and is skipped otherwise; it prints no
value:

```sh
SMS_MSG91_AUTH_KEY=<the auth key> \
SMS_MSG91_TEST_TEMPLATE=<an approved template id without variables> \
SMS_MSG91_TEST_TO=<the recipient, E.164> \
npx vitest run test/live.test.ts
```

`SMS_MSG91_FROM` sets the sender id.
