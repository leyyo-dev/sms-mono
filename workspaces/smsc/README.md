<!-- prettier-ignore-start -->
<!-- banner:start -->
```text
 ░███████ ░█████████████  ░███████  ░███████ ░█████████████  ░███████  ░███████
░██       ░██   ░██   ░██░██░██████░██       ░██   ░██   ░██░██       ░██    ░██
 ░███████ ░██   ░██   ░██ ░███████  ░███████ ░██   ░██   ░██ ░███████ ░██
       ░██░██   ░██   ░██       ░██       ░██░██   ░██   ░██       ░██░██    ░██
 ░███████ ░██   ░██   ░██ ░███████  ░███████ ░██   ░██   ░██ ░███████  ░███████
```
<!-- banner:end -->
<!-- prettier-ignore-end -->

🟩 leyyo
🟩 sms
🟩 smsc
🟩 ukraine
🟩 europe
🟩 http
🟩 experimental

🟦 typescript

🟥 x-be-component
🟥 x-mr-child

Stability: experimental, no stability promise yet.

# @leyyo/sms-smsc

The [SMSC](https://smsc.ua) (Ukraine) driver of the Leyyo SMS senders: `POST /sys/send.php` of its
HTTP API through `HttpClient` of `@leyyo/http`, without an SDK, the credentials of the account in
the form body. SMS only: SMSC also makes calls and sends Viber, WhatsApp, Telegram and e-mail
messages over the same address; the driver never does. It extends `SmsBase` of `@leyyo/sms`, so it
has the same `send`, setup, health check, metrics and errors as every SMS driver. The application
attaches an http-client provider (`@leyyo/http-fetch`, `@leyyo/http-axios`).

```ts
import { FetchProvider } from '@leyyo/http-fetch';
import { SMS_SMSC_CONFIG, SmsSmsc } from '@leyyo/sms-smsc';

FetchProvider.create().client({ timeoutMs: 60_000 }).attach();
SmsSmsc.configure(SMS_SMSC_CONFIG); // `main`, SMS_SMSC_*
```

| Option          | `SMS_SMSC_*`      | Default              | What it is                                                                                                   |
| --------------- | ----------------- | -------------------- | ------------------------------------------------------------------------------------------------------------ |
| `apiKey`        | `API_KEY`         | none                 | an API key of the account (`apikey`); used alone, the login and password are not sent                        |
| `login`         | `LOGIN`           | none                 | the login of the account, when there is no API key                                                           |
| `password`      | `PASSWORD`        | none                 | the password of the account (`psw`), when there is no API key                                                |
| `from`          | `FROM`            | the account's sender | the sender of the messages that give none, registered in the account                                         |
| `reportSecret`  | `REPORT_SECRET`   | none                 | the secret string of the handler address (`?sha1=<secret>`), which signs the delivery statuses               |
| `baseUrl`       | `BASE_URL`        | `https://smsc.ua`    | the address of the API: SMSC's reserve server (`https://www2.smsc.ua`), a proxy, a test                      |
| `insecure`      | `INSECURE_REASON` | none                 | `{ reason }`: the exception from the transport policy of `@leyyo/core` for an `http://` baseUrl off loopback |
| `callTimeoutMs` | `CALL_TIMEOUT_MS` | 1 minute             | one send; also the client's limit; `0` for none                                                              |
| `eager`         | `EAGER`           | off                  | open the connection at start, not on its first send; `SMS_EAGER` wins over it                                |

An `http://` `baseUrl` off loopback is refused when the connection is attached, or at start for a
config (`leyyo.core.transport.refused`), not on its first call; `insecure: { reason }`
(`SMS_SMSC_INSECURE_REASON`) or the trusted network of the deployment (`TRANSPORT_TRUSTED_HOSTS`)
lets it through; loopback needs neither.

`apiKey`, `login`, `password` and `baseUrl` are sealed; `apiKey`, `password` and `reportSecret`
secret. Without an API key, or a login and a password, the connect stops
(`leyyo.sms.smsc.missing-credentials`). The credentials go only in the body, never in an address.
The client sends no correlation id and no baggage. `connectTimeoutMs` is not used: opening makes no
call.

> Written from the provider's documentation and not tried on a real account yet: send one real
> message before you rely on it.

## How it sends

- **Connect** makes no call. **`ping`** reads the balance of the account (`/sys/balance.php`), which
  proves the credentials and sends nothing. SMSC takes at most ten of them a minute (code `9`,
  `SmsQuotaError`).
- **One request per message**: every recipient in `phones`, in E.164 with `+`; without the `+` SMSC
  may correct a number into another one. SMSC documents no limit of numbers per request, so the
  driver sets none.
- **Form body**: `phones`, `mes`, `sender`, `time`, `valid`, `charset=utf-8` (its default is
  windows-1251), `op=1` (the outcome of every number) and `fmt=3` (a JSON answer). SMSC finds the
  encoding of the SMS itself. A phone number as the sender goes without `+`.
- **Scheduled**: `sendAt` is `time` as `0` and a Unix time, rounded up to the second: the form
  without a time zone. The documentation gives no limit for it.
- **Validity**: `validityMs` is `valid` as `hh:mm`, rounded up to the minute, from 1 minute to 24
  hours.
- **Refused before the call** (`SmsInvalidError` with the `field`):

  | What                                                                                                                                                                                 | `field`    |
  | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------- |
  | a `template`: a send takes no template id                                                                                                                                            | `template` |
  | a text of more than 1000 characters (`SMS_SMSC_MAX_TEXT`)                                                                                                                            | `text`     |
  | a text that starts with a prefix of another channel (`__CALL__`, `__VIBER__`, `__SOC__`, `__MAIL__`, `__BOT__`, `__PING__`, `__HLR__`, `__AUTH__`): SMSC would not send it as an SMS | `text`     |
  | a text with a line of only `~~~`: SMSC keeps what follows as the sender's comment and does not send it                                                                               | `text`     |
  | a `validityMs` under 1 minute or over 24 hours                                                                                                                                       | `validity` |

- **Dropped**: `reference` and `tags`. SMSC takes an `id` of the caller, but it is the message id of
  the reports, so the driver leaves it to SMSC.
- **Answer**: one `id` for the whole request, the `messageId` of the send; the results carry none of
  their own. `phones` says per number what was refused, matched by the number: a known error is the
  `reason` `err-248`, a status without one `status-25`. When every number was refused the send
  fails with the class of the first one. A number the answer leaves out, or with a code that does
  not say what became of it (`220`, the operator's queue is full and SMSC tries again; `245`; an
  unknown one), has the reason `not-answered`: its message may have gone, so do not send it again
  blindly. When none was accepted and one is `not-answered`, the send fails with `SmsProviderError`
  and every recipient is `unknown`; the answer is in the error's sensitive params.
- **Parts**: for one recipient those SMSC counts (`cnt`); for several the count of the base, as the
  documentation gives `cnt` both as the parts of the message and as those of all numbers.
- **Test mode** of the account ("Режим тестування"): SMSC answers as usual and sends nothing.
- No retries (`retry: false`). SMSC refuses the same request within a minute (`9`), so after a send
  that timed out, a `9` for the same message may mean that the first one went.

## Delivery reports

`report` reads the delivery statuses SMSC posts to the handler address set in the settings of the
account. Give it the address with a secret string: `https://velo.example/sms/smsc?sha1=<secret>`
(letters, digits, `-` and `_`), and the same secret as `reportSecret`. SMSC puts the SHA1 of
`id:phone:status:<secret>` in its place, in the body; the driver checks it in constant time, and
takes neither the `md5` nor the `crc32` SMSC offers beside it. **The hash covers the id, the number
and the status, not the error code or the time.** The body is a form; add `&fmt=3` for JSON (XML is
not read). An answer other than `200` or `404` is tried again every 4 minutes, 50 times.

A status answers one report: `id` as the `messageId` (the same for every recipient of a send, so a
report is told apart by its `to`), `phone` as `to`, `ts` as `at`, `err` as the reason (`err-13`;
the status, `status-3`, without one). `-2` and `-1` are `queued`, `0` `sent`, `1`, `2` and `4`
(the short link was opened) `delivered`, `3` `expired`, `20` `failed`, `22` to `25` `rejected`,
`-3` and any other `unknown`; so is any status with the error `245` (the operator never said).

SMSC calls the same address for other things: a status of another type (a call, Viber, HLR) is
checked and answers no report; an incoming message (`mes`) and a call of a number confirmation
(`waitcall`) answer none either, and are not checked, as nothing of them is read.

## Errors

The `error_code` first (always with a `200`), then the error or status of the numbers, then the
HTTP status (`classOfStatus` of the base):

| SMSC                                                                                                                                                                                 | Error                    |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------ |
| `2` (credentials, or an IP address not allowed); a number's `239`; 401, 403                                                                                                          | `SmsAuthenticationError` |
| `3` (money), `4` (the IP address is blocked for a while), `9` (the same request within a minute, or 15 at once); a number's `247`, `251`, status `24`; 429                           | `SmsQuotaError`          |
| `7`, `8` (the number); a number's `1`, `11`, `21`, `248`, `249`, status `22`, `25`                                                                                                   | `SmsInvalidNumberError`  |
| `1` (parameters), `5` (date), `6` (a forbidden text or sender); a number's `6`, `12`, `13`, `219`, `238`, `243`, `244`, `246`, `250`, `252` to `255`, status `20`, `23`; another 4xx | `SmsRejectedError`       |
| HTTP 502, 503; SMSC not reached                                                                                                                                                      | `SmsUnavailableError`    |
| HTTP 408, 504; the client's or the call's time limit                                                                                                                                 | `SmsTimeoutError`        |
| any other code; another 5xx; an answer without an id, or that leaves a recipient out                                                                                                 | `SmsProviderError`       |

Relied on: [the HTTP API](https://smsc.ua/api/http/) (in Ukrainian), read 2026-12-28. Left open by
it: the limit of numbers per request and of the send time, the meaning of `cnt` for several
numbers, and how `phones` shows a number that was taken (read as: no error and no status of a
failure).

## Tests

`smsSuite` and the driver's own checks run against a fake of the HTTP API on a local HTTP server
(`vitestKit.useHttpServer` of `@leyyo/test`) through `@leyyo/http-fetch`; no test reaches the
network.

`test/live.test.ts` sends one real SMS when these are set, and is skipped otherwise; it prints no
value:

```sh
SMS_SMSC_API_KEY=<an API key of the account> \
SMS_SMSC_TEST_TO=<the recipient, E.164> \
npx vitest run test/live.test.ts
```

`SMS_SMSC_LOGIN` and `SMS_SMSC_PASSWORD` replace the key; `SMS_SMSC_FROM` sets the sender.
