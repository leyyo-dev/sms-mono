<!-- prettier-ignore-start -->
<!-- banner:start -->
```text
                                       d8b
                                       Y8P

.d8888b  88888b.d88b.  .d8888b         888 .d8888b  88888b.d88b.  .d8888b
88K      888 "888 "88b 88K             888 88K      888 "888 "88b 88K
"Y8888b. 888  888  888 "Y8888b. 888888 888 "Y8888b. 888  888  888 "Y8888b.
     X88 888  888  888      X88        888      X88 888  888  888      X88
 88888P' 888  888  888  88888P'        888  88888P' 888  888  888  88888P'
```
<!-- banner:end -->
<!-- prettier-ignore-end -->

🟩 leyyo
🟩 sms
🟩 isms
🟩 malaysia
🟩 asia
🟩 http
🟩 experimental

🟦 typescript

🟥 x-be-component
🟥 x-mr-child

Stability: experimental, no stability promise yet.

# @leyyo/sms-isms

The [iSMS](https://www.isms.com.my) (Malaysia) driver of the Leyyo SMS senders:
`POST /isms_send_json.php` of its JSON API through `HttpClient` of `@leyyo/http`, without an SDK, the
username and the password of the account in the body. SMS only: the WhatsApp fields of the API are
never sent. It extends `SmsBase` of `@leyyo/sms`, so it has the same `send`, setup, health
check, metrics and errors as every SMS driver. The application attaches an http-client provider
(`@leyyo/http-fetch`, `@leyyo/http-axios`).

```ts
import { FetchProvider } from '@leyyo/http-fetch';
import { SMS_ISMS_CONFIG, SmsIsms } from '@leyyo/sms-isms';

FetchProvider.create().client({ timeoutMs: 30_000 }).attach();
SmsIsms.configure(SMS_ISMS_CONFIG); // `main`, SMS_ISMS_*
```

| Option          | `SMS_ISMS_*`      | Default                   | What it is                                                                                                   |
| --------------- | ----------------- | ------------------------- | ------------------------------------------------------------------------------------------------------------ |
| `username`      | `USERNAME`        | required                  | `un`: the username of the account                                                                            |
| `password`      | `PASSWORD`        | required                  | `pwd`: the password of the account                                                                           |
| `from`          | `FROM`            | the number iSMS assigns   | `sendid`: the registered sender ID of the messages that give none                                            |
| `agreedTerm`    | `AGREED_TERM`     | off                       | sends `agreedterm=YES`: **you accept the terms and conditions of iSMS**                                      |
| `reportSecret`  | `REPORT_SECRET`   | none                      | the secret of the callback address set in the account (`?secret=...`), checked by `report`                   |
| `baseUrl`       | `BASE_URL`        | `https://www.isms.com.my` | the address of the API: a proxy, a test                                                                      |
| `insecure`      | `INSECURE_REASON` | none                      | `{ reason }`: the exception from the transport policy of `@leyyo/core` for an `http://` baseUrl off loopback |
| `callTimeoutMs` | `CALL_TIMEOUT_MS` | 1 minute                  | one send; also the client's limit; `0` for none                                                              |
| `eager`         | `EAGER`           | off                       | open the connection at start, not on its first send; `SMS_EAGER` wins over it                                |

An `http://` `baseUrl` off loopback is refused when the connection is attached, or at start for a
config (`leyyo.core.transport.refused`), not on its first call; `insecure: { reason }`
(`SMS_ISMS_INSECURE_REASON`) or the trusted network of the deployment
(`TRANSPORT_TRUSTED_HOSTS`) lets it through; loopback needs neither.

`username`, `password` and `baseUrl` are sealed, `password` and `reportSecret` secret. A missing or
empty username or password stops the connect (`leyyo.sms.isms.missing-credentials`). iSMS takes calls
only from **IP addresses whitelisted** on the account; another one fails as an authentication error
(`-1003`). iSMS refuses messages (`-1013`) until its terms are accepted: the driver never accepts them
on its own, only with `agreedTerm`. The client sends no correlation id and no baggage. `connectTimeoutMs` is not used: opening
makes no call.

> Written from the provider's documentation and not tried on a real account yet: send one real
> message before you rely on it.

## How it sends

- **Connect** makes no call. **`ping`** reads the credit balance (`POST /isms_balance_json.php`), which
  proves the credentials and sends nothing. Only prepaid accounts have a balance; the answer to a
  postpaid one ("INVALID ACCOUNT TYPE") proves the credentials too, so the ping passes.
- **One request per message**, to at most 50 recipients (`SMS_ISMS_MAX_RECIPIENTS`): one entry of
  `messages` each, the number without `+`.
- **JSON body**: `un`, `pwd`, `type`, `messages`, `sendid`, `agreedterm`. `type` is `1` (ASCII) for a
  text of ASCII characters only, else `2` (Unicode): iSMS documents no GSM-7, so `é` and `€` make a
  text Unicode, which holds fewer characters.
- **Parts** as iSMS counts them: 153 characters and 146 for each next part, 63 and 56 for Unicode. A
  brand name iSMS puts before the texts of the account counts too; the driver cannot see it.
- **Refused before the call** (`SmsInvalidError` with the `field`):

  | What                                                                                                                       | `field`    |
  | -------------------------------------------------------------------------------------------------------------------------- | ---------- |
  | a sender that is not 1 to 11 letters and digits, a phone number too                                                        | `from`     |
  | a `template`: the API has no templates                                                                                     | `template` |
  | a text over 737 characters, 287 for Unicode (5 parts)                                                                      | `text`     |
  | a text with `%name%`, `%hpno%`, `%email%`, `%dob%` or `%desc%`, which iSMS would replace with the data of its contact list | `text`     |
  | more than 50 recipients                                                                                                    | `to`       |
  | a `sendAt`: the format and the time zone of `sendlater` are not documented                                                 | `send-at`  |
  | a `validityMs`: the request has no validity                                                                                | `validity` |

- **Dropped**: `reference`, `tags`.
- **Answer**: `results` has a `code` for every number, matched by number. `2000` with an `sms_id` is
  accepted; a refused one has the code as its `reason`. A number the answer leaves out, or gives
  `-1000`, an unknown code or no id, is `not-answered`: it may still have got the message.
- **Nobody accepted**: the send fails with the class the codes share, `SmsRejectedError` when they
  differ, and `SmsProviderError` (every recipient `unknown`) when one is `not-answered`.
- No retries (`docs/design.md`), and the mirror servers of iSMS are not used: a send that timed out
  may have gone.

## Delivery reports

iSMS calls the callback address set in the settings of the account; there is no address per message.
It is a **GET** with `msisdn`, `trx_id` and `dn_status` in the query, so the application needs a GET
route for it, which hands the address to `report`. iSMS signs none, so give it the address with a
secret, `https://<host>/<path>?secret=<reportSecret>`, compared in constant time. iSMS shows its
fields after a `?`, so a second `?` in the address is read as `&` (write one of the secret itself as
`%3F`).

One report per call: `trx_id` as `messageId`, the `sms_id` of the send; without it there is no report.
A report has no time, so `at` is left out.

| `dn_status`                     | Status     |
| ------------------------------- | ---------- |
| `PENDING`                       | `queued`   |
| `ACCEPTED`, `SENT`, `DELIVERED` | `sent`     |
| `UNDELIVERED`                   | `failed`   |
| `FAIL`                          | `rejected` |
| another                         | `unknown`  |

**`DELIVERED` is `sent`, not `delivered`**: iSMS says that in Malaysia it confirms the delivery to the
operator's message center, never to the handset. The `providerStatus` keeps the word.

## Errors

The `code` of the answer first (also in a `200`), then the status:

| iSMS code                                                                                                                    | Error                    |
| ---------------------------------------------------------------------------------------------------------------------------- | ------------------------ |
| `-1001` (username or password), `-1002` (suspended or expired), `-1003` (IP address), `-1013` (terms not accepted); 401, 403 | `SmsAuthenticationError` |
| `-1008` (an invalid number; also a missing parameter, but the driver sends them all)                                         | `SmsInvalidNumberError`  |
| `-1005`, `-1006`, `-1007`, `-1009` (prohibited content), `-1010`, `-1012`, `-1014`, `-1015`; another 4xx                     | `SmsRejectedError`       |
| `-1004` (credits; iSMS sends nothing of the request); 429                                                                    | `SmsQuotaError`          |
| 502, 503; not reached                                                                                                        | `SmsUnavailableError`    |
| 408, 504; the client's or the call's time limit                                                                              | `SmsTimeoutError`        |
| `-1000`, another code; another 5xx; an answer that cannot be read                                                            | `SmsProviderError`       |

Relied on: [the SMS API](https://www.isms.com.my/sms_api.php),
[its reference](https://www.isms.com.my/REST_API_REFFERENCE.php) and the
[API documentation](https://www.isms.com.my/sms-api-documentation.php), read 2026-12-28. The pages do
not agree on `-1009`: prohibited content for the JSON API, an invalid number for the older REST one;
the driver takes the first. Not documented: `sendlater`, the status of errors, a rate limit, an escape
for the `%name%` tokens, and the callback address when it has a query.

## Tests

`smsSuite` and the driver's own checks run against a fake of the HTTP API on a local HTTP server
(`vitestKit.useHttpServer` of `@leyyo/test`) through `@leyyo/http-fetch`; no test reaches the
network.

`test/live.test.ts` sends one real SMS when these are set, and is skipped otherwise; it prints no
value:

```sh
SMS_ISMS_USERNAME=<the username of the account> \
SMS_ISMS_PASSWORD=<its password> \
SMS_ISMS_TEST_TO=<the recipient, E.164> \
npx vitest run test/live.test.ts
```

`SMS_ISMS_FROM` sets the sender. The address the test runs from must be whitelisted.
