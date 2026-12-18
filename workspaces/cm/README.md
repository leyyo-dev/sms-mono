<!-- prettier-ignore-start -->
<!-- banner:start -->
```text
 ░███████ ░█████████████  ░███████  ░███████ ░█████████████
░██       ░██   ░██   ░██░██░██████░██    ░██░██   ░██   ░██
 ░███████ ░██   ░██   ░██ ░███████ ░██       ░██   ░██   ░██
       ░██░██   ░██   ░██       ░██░██    ░██░██   ░██   ░██
 ░███████ ░██   ░██   ░██ ░███████  ░███████ ░██   ░██   ░██
```
<!-- banner:end -->
<!-- prettier-ignore-end -->

🟩 leyyo
🟩 sms
🟩 cm
🟩 netherlands
🟩 europe
🟩 http
🟩 experimental

🟦 typescript

🟥 x-be-component
🟥 x-mr-child

Stability: experimental, no stability promise yet.

# @leyyo/sms-cm

The [CM.com](https://www.cm.com) driver of the Leyyo SMS senders: `POST /v1.0/message` of its
Business Messaging API, restricted to the SMS channel, through `HttpClient` of `@leyyo/http`, the
product token in the `X-CM-PRODUCTTOKEN` header. It extends `SmsBase` of `@leyyo/sms`, so it has
the same `send`, setup, health check, metrics and errors as every SMS driver. The application
attaches an http-client provider (`@leyyo/http-fetch`, `@leyyo/http-axios`). No SDK.

```ts
import { FetchProvider } from '@leyyo/http-fetch';
import { SMS_CM_CONFIG, SmsCm } from '@leyyo/sms-cm';

FetchProvider.create().client({ timeoutMs: 30_000 }).attach();
SmsCm.configure(SMS_CM_CONFIG); // `main`, SMS_CM_*
```

| Option          | `SMS_CM_*`        | Default                       | What it is                                                                                                   |
| --------------- | ----------------- | ----------------------------- | ------------------------------------------------------------------------------------------------------------ |
| `productToken`  | `PRODUCT_TOKEN`   | required                      | the product token of the account (a GUID, with its hyphens), from the Channels app                           |
| `from`          | `FROM`            | none                          | the sender of the messages that give none; CM.com needs one in every message                                 |
| `reportSecret`  | `REPORT_SECRET`   | none                          | the `secret` query parameter of the status report address, checked by `report`                               |
| `baseUrl`       | `BASE_URL`        | `https://gw.messaging.cm.com` | the address of the gateway (a proxy, the non-Cloudflare endpoint CM.com gives on request, a test)            |
| `insecure`      | `INSECURE_REASON` | none                          | `{ reason }`: the exception from the transport policy of `@leyyo/core` for an `http://` baseUrl off loopback |
| `callTimeoutMs` | `CALL_TIMEOUT_MS` | 1 minute                      | one send; also the client's limit; `0` for none                                                              |
| `eager`         | `EAGER`           | off                           | open the connection at start, not on its first send; `SMS_EAGER` wins over it                                |

An `http://` `baseUrl` off loopback is refused when the connection is attached, or at start for a
config (`leyyo.core.transport.refused`); `insecure: { reason }` (`SMS_CM_INSECURE_REASON`) or the
trusted network of the deployment (`TRANSPORT_TRUSTED_HOSTS`) lets it through; loopback needs
neither.

`productToken` and `baseUrl` are sealed, `productToken` and `reportSecret` secret. An empty product
token stops the connect (`leyyo.sms.cm.missing-product-token`). The client sends no correlation id,
no baggage and no `Authorization` header. `connectTimeoutMs` is not used: opening makes no call,
nor does `ping` (it only checks that the connection is open): the API has no free call.

## How it sends

- **One message per send**: one entry of `messages.msg` with every recipient in `to`
  (`[{ number }]`). CM.com recommends at most 1,000 messages a request (more may slow the sending);
  the driver does not cut a send.
- **Body**: `from`, `to`, `body` (`type: 'auto'`, so CM.com picks GSM-7 or Unicode from the text),
  `reference`, `allowedChannels: ['SMS']` (only SMS, never another channel of the account),
  `minimumNumberOfMessageParts: 1`, `maximumNumberOfMessageParts: 8` (`SMS_CM_MAX_PARTS`),
  `validity` (`validityMs` in minutes, rounded up, at least `1m`: `90m`), `customGrouping` (the
  caller's `reference`).
- **Numbers**: `00`, the country code and the number, digits only (`0044...`), as CM.com asks. A
  phone number as sender is written the same way; an alphanumeric sender or a short code as it is.
- **Reference**: CM.com answers no id of its own, and its status reports carry only the
  `reference` of the message. The driver gives every send a fresh reference (32 hex digits,
  within CM.com's 1 to 32 alphanumeric characters): it is the `messageId` of the send and of its
  status reports.
- **The caller's reference** goes as `customGrouping` (up to 100 characters, echoed in status
  reports only when CM.com support turns the custom groupings on); a longer one is dropped.
- **Refused before the call** (`SmsInvalidError` with the `field`):

  | What                                                                        | `field`    |
  | --------------------------------------------------------------------------- | ---------- |
  | a `template`: the SMS channel sends a text                                  | `template` |
  | a message without a sender (`from`), which CM.com rejects                   | `from`     |
  | a text over 8 parts (1,224 GSM-7 or 536 UCS-2 characters)                   | `text`     |
  | a `sendAt`: the API has no send time                                        | `send-at`  |
  | a `validityMs` above 24 hours, the longest (and default) validity of CM.com | `validity` |

- **Sender ids**: CM.com allows 11 alphanumeric characters or 16 digits; no signs
  (`senderChars` is empty).
- **Dropped**: `tags` (the API keeps none).
- **Answer**: a message per recipient with `to`, `status` (`Accepted` or `Rejected`), `parts` and
  `messageErrorCode`; a rejected recipient is a refused result with its code as `reason`
  (`303`), and the parts of an accepted one are its `segments`. When every recipient is rejected
  the send fails with the class of the first code.
- A validity under 30 minutes is not guaranteed by CM.com; validity is best effort.
- No retries (`docs/design.md`).

## Delivery reports

`report` reads the JSON status reports (`{ messages: { msg } }`, one `msg` or a list), checked by
the secret of its address: set the status report webhook of the SMS gateway in the Channels app
to JSON and to an address with `?secret=<reportSecret>` (`SMS_CM_REPORT_SECRET`), since CM.com
signs no report (it documents only its source IP ranges). The `messageId` is `reference`, the
driver's reference of the send; `to` comes back in E.164. `status.code` `0` (accepted by the
operator) is `sent`, `1` `rejected`, `2` `delivered`, `3` `failed`, `4` (read) `delivered`;
`status.errorCode` (else `errorDescription`) is the reason of the others. The `received` time is
on the wall clock of CET/CEST without an offset, so it is left out. The XML format is not read.
CM.com tries a report again for up to 7 days until it gets a success answer; a status may turn
to failed after a delivered one.

## Errors

CM.com's code first (`errorCode` of the answer; for `201`, some messages failed, the
`messageErrorCode` of the first rejected one), then the status (`classOfStatus` of the base). The
code is the `reason` of the error.

| CM.com code                                                                            | Error                    |
| -------------------------------------------------------------------------------------- | ------------------------ |
| `101` (no account for the token), `103` (wrong token), `301` (sender); 401, 403        | `SmsAuthenticationError` |
| `302`, `303` (an invalid number)                                                       | `SmsInvalidNumberError`  |
| `202`, `203`, `304`, `305`, `307`, `401` (spam), `402` (blacklist), `403`; another 4xx | `SmsRejectedError`       |
| `102` (balance too low); 429                                                           | `SmsQuotaError`          |
| 502, 503; not reached                                                                  | `SmsUnavailableError`    |
| 408, 504; the client's or the call's time limit                                        | `SmsTimeoutError`        |
| `500`, `999`; another 5xx; an answer without messages                                  | `SmsProviderError`       |

Relied on: [Business Messaging basics](https://developers.cm.com/messaging/docs/integration) (the
endpoint, the product token header), [Business Messaging features](https://developers.cm.com/messaging/docs/shared-features)
(`validity`, `reference`, `customGrouping`, `allowedChannels`, the sender rules, the number form,
the batch size), [SMS](https://developers.cm.com/messaging/docs/sms) (`body.type`, the parts),
[Responses & errors - JSON](https://developers.cm.com/messaging/docs/responses-errors-json) (the
answer, the HTTP statuses, the error codes) and
[Incoming status reports](https://developers.cm.com/messaging/docs/incoming-status-report) (the
JSON report, its status codes, its retries), read 2026-12-18. The docs do not say how a phone
number as sender is written; the driver uses the form of the recipients.

## Tests

`smsSuite` and the driver's own checks run against a fake of the API on a local HTTP server
(`vitestKit.useHttpServer` of `@leyyo/test`) through `@leyyo/http-fetch`; no test reaches the
network.

`test/live.test.ts` sends one real SMS when these are set, and is skipped otherwise; it prints no
value:

```sh
SMS_CM_PRODUCT_TOKEN=<the product token> \
SMS_CM_FROM=<an allowed sender> \
SMS_CM_TEST_TO=<the recipient, E.164> \
npx vitest run test/live.test.ts
```
