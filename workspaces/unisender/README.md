<!-- prettier-ignore-start -->
<!-- banner:start -->
```text
 ░███████ ░█████████████  ░███████
░██       ░██   ░██   ░██░██
 ░███████ ░██   ░██   ░██ ░███████
       ░██░██   ░██   ░██       ░██
 ░███████ ░██   ░██   ░██ ░███████

                    ░██                                     ░██
                                                            ░██
░██    ░██░████████ ░██ ░███████  ░███████ ░████████  ░████████ ░███████ ░██░████
░██    ░██░██    ░██░██░██       ░██    ░██░██    ░██░██    ░██░██    ░██░███
░██    ░██░██    ░██░██ ░███████ ░█████████░██    ░██░██    ░██░█████████░██
░██   ░███░██    ░██░██       ░██░██       ░██    ░██░██   ░███░██       ░██
 ░█████░██░██    ░██░██ ░███████  ░███████ ░██    ░██ ░█████░██ ░███████ ░██
```
<!-- banner:end -->
<!-- prettier-ignore-end -->

🟩 leyyo
🟩 sms
🟩 unisender
🟩 russia
🟩 europe
🟩 http
🟩 experimental

🟦 typescript

🟥 x-be-component
🟥 x-mr-child

Stability: experimental, no stability promise yet.

# @leyyo/sms-unisender

The [Unisender](https://www.unisender.com) (Russia and Belarus) driver of the Leyyo SMS senders: the
method `sendSms` of its HTTP API through `HttpClient` of `@leyyo/http`, without an SDK, the API key of
the account in the body. It calls no other method: no campaigns, no contact lists, no e-mail. It
extends `SmsBase` of `@leyyo/sms`, so it has the same `send`, setup, health check, metrics and errors
as every SMS driver. The application attaches an http-client provider (`@leyyo/http-fetch`,
`@leyyo/http-axios`).

```ts
import { FetchProvider } from '@leyyo/http-fetch';
import { SMS_UNISENDER_CONFIG, SmsUnisender } from '@leyyo/sms-unisender';

FetchProvider.create().client({ timeoutMs: 60_000 }).attach();
SmsUnisender.configure(SMS_UNISENDER_CONFIG); // `main`, SMS_UNISENDER_*
```

| Option          | `SMS_UNISENDER_*` | Default                     | What it is                                                                                                                                          |
| --------------- | ----------------- | --------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| `apiKey`        | `API_KEY`         | required                    | the API key of the account, under "Интеграция и API" of its settings (the access to the API has to be on); it also checks the webhook notifications |
| `from`          | `FROM`            | none                        | the sender (alpha name) of the messages that give none, registered through Unisender for the country; every message needs one                       |
| `baseUrl`       | `BASE_URL`        | `https://api.unisender.com` | the address of the API: a proxy, a test                                                                                                             |
| `insecure`      | `INSECURE_REASON` | none                        | `{ reason }`: the exception from the transport policy of `@leyyo/core` for an `http://` baseUrl off loopback                                        |
| `callTimeoutMs` | `CALL_TIMEOUT_MS` | 1 minute                    | one send; also the client's limit; `0` for none                                                                                                     |
| `eager`         | `EAGER`           | off                         | open the connection at start, not on its first send; `SMS_EAGER` wins over it                                                                       |

An `http://` `baseUrl` off loopback is refused when the connection is attached, or at start for a
config (`leyyo.core.transport.refused`), not on its first call; `insecure: { reason }`
(`SMS_UNISENDER_INSECURE_REASON`) or the trusted network of the deployment
(`TRANSPORT_TRUSTED_HOSTS`) lets it through; loopback needs neither.

`apiKey` and `baseUrl` are sealed, `apiKey` is secret. A missing or empty key stops the connect
(`leyyo.sms.unisender.missing-api-key`). The key goes only in the body, as Unisender advises, never
in an address. The client sends no correlation id and no baggage. `connectTimeoutMs` is not used:
opening makes no call.

> Written from the provider's documentation and not tried on a real account yet: send one real
> message before you rely on it.

## How it sends

- **Connect** and **`ping`** make no call: Unisender documents no call that only proves the key, so
  a wrong one shows on the first send.
- **One call per message**: `POST /en/api/sendSms`, every recipient in `phone`, in E.164 without `+`
  and separated by commas, at most 150 (`SMS_UNISENDER_MAX_RECIPIENTS`). Unisender takes 300 calls
  of `sendSms` a minute per key or IP address.
- **Form body**: `format=json`, `api_key`, `phone`, `sender` and `text`. There is no flag for
  Unicode: Unisender takes UTF-8 and counts the parts itself. It ignores substitution marks in the
  text.
- **Refused before the call** (`SmsInvalidError` with the `field`):

  | What                                                                                                                                                                | `field`    |
  | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------- |
  | no sender, or one that is not 3 to 11 Latin letters, digits, `-`, `_` and `.` with a letter: Unisender sends from a registered alpha name only, never from a number | `from`     |
  | a text of more than 1000 characters                                                                                                                                 | `text`     |
  | a `template`: `sendSms` takes a text                                                                                                                                | `template` |
  | more than 150 recipients                                                                                                                                            | `to`       |
  | a `sendAt`: only campaigns are scheduled                                                                                                                            | `send-at`  |
  | a `validityMs`: `sendSms` has none                                                                                                                                  | `validity` |

- **Dropped**: `reference` and `tags`. The webhook page speaks of a parameter `metadata` of
  `sendSms`, but the page of the method does not list it, so the driver does not send it.
- **Answer**: `result` is an object for one number and a list for several, matched by `phone`; the
  `sms_id` is the `messageId` of the recipient. A recipient with a code of its own that says nothing
  went is refused with the code as its `reason`. One without an entry or an `sms_id`, or with an
  unclear code, has the reason `not-answered`: its message may have gone, so do not send it again
  blindly. When none was accepted and one is `not-answered`, the send fails with `SmsProviderError`
  and every recipient is `unknown`; the answer is in the error's sensitive params.
- **One recipient of several**: when the whole call fails with a code about one number
  (`dest_invalid`, `has_been_sent`, `unsubscribed_globally`), Unisender does not say which one, nor
  whether the others were sent. The send fails with `SmsProviderError` and the code as its reason,
  every recipient `unknown`. Where that matters, send to one recipient per message.
- **One minute**: Unisender refuses a second SMS to the same number within a minute
  (`has_been_sent`).
- No retries (`retry: false`).

## Delivery reports

`report` reads the webhook notifications of the event `sms_status`. Set the webhook with Unisender's
method `setHook` (the driver never calls it), `events[sms_status]=*` and `event_format=json_post`;
the settings of the account, under "Webhook", list it and turn it on and off. Unisender recommends
`json_post_gzip`; take it only when the server unpacks the body before `report` gets it.

The `auth` of a notification is the MD5 of its body with the API key in the place of `auth`; the
driver checks it over the body exactly as it came, in constant time. There is no other secret: after
the key is renewed, notifications signed with the old one are refused.

Both forms are read: a list of events per user (`single_event=0`, the default) and one event
(`single_event=1`). Every `sms_status` with an `sms_id` answers a report: `sms_id` (the `messageId` of
the recipient's result), `phone` as `to` and `event_time`, in UTC, as `at`. Other events, and the SMS
of campaigns, which have no `sms_id`, are checked and answer none.

`not_sent` is `queued`, `ok_sent` `sent`, `ok_delivered` `delivered`, `err_expired` `expired`,
`err_src_invalid`, `err_dest_invalid` and `err_not_allowed` `rejected`, `err_skip_letter`,
`err_delivery_failed`, `err_lost` and `err_internal` `failed`. Unisender may add statuses: a new
`err_…` is `failed`, a new `ok_…` `sent`, any other `unknown`. An `err_…` status is the reason. Only
`ok_delivered` is final: it may still come after `err_expired`, so act on the latest `at`.

## Errors

The `code` first (also in a `200`), then the status (`classOfStatus` of the base); the code is the
`reason`:

| Unisender                                                                                                                                                                  | Error                    |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------ |
| `invalid_api_key`, `access_denied`; 401, 403                                                                                                                               | `SmsAuthenticationError` |
| `not_enough_money`, `api_call_limit_exceeded_for_api_key`, `api_call_limit_exceeded_for_ip`; 429                                                                           | `SmsQuotaError`          |
| `dest_invalid`                                                                                                                                                             | `SmsInvalidNumberError`  |
| `src_invalid`, `invalid_arg` (also an alpha name that is not registered), `unknown_method`, `has_been_sent` (less than a minute ago), `unsubscribed_globally`; another 4xx | `SmsRejectedError`       |
| `retry_later`; 502, 503; Unisender not reached                                                                                                                             | `SmsUnavailableError`    |
| 408, 504; the client's or the call's time limit                                                                                                                            | `SmsTimeoutError`        |
| `unspecified`, any other code in a `200`; another 5xx; a code about one of several recipients; an answer that leaves every recipient out                                   | `SmsProviderError`       |

Relied on (in Russian): [sendSms](https://www.unisender.com/ru/support/api/messages/sendsms/),
[the SMS API](https://www.unisender.com/ru/support/api/common/sms-rassylka/),
[the error codes](https://www.unisender.com/ru/support/api/common/api-errors/),
[the statuses](https://www.unisender.com/ru/support/api/messages/check-sms/),
[the webhooks](https://www.unisender.com/ru/support/api/common/sistema-uvedomlenij-o-sobytiyah-webhooks/)
and [the rules of a sender name](https://www.unisender.com/ru/support/sms/how-to-start-sms-campaign/),
read 2026-12-28. Left open by them: the HTTP status of an error, and how a call to several numbers
answers when only some of them are refused.

## Tests

`smsSuite` and the driver's own checks run against a fake of the HTTP API on a local HTTP server
(`vitestKit.useHttpServer` of `@leyyo/test`) through `@leyyo/http-fetch`; no test reaches the
network.

`test/live.test.ts` sends one real SMS when these are set, and is skipped otherwise; it prints no
value:

```sh
SMS_UNISENDER_API_KEY=<the API key of the account> \
SMS_UNISENDER_FROM=<a registered alpha name> \
SMS_UNISENDER_TEST_TO=<the recipient, E.164> \
npx vitest run test/live.test.ts
```
