<!-- prettier-ignore-start -->
<!-- banner:start -->
```text
 ░███████ ░█████████████  ░███████
░██       ░██   ░██   ░██░██
 ░███████ ░██   ░██   ░██ ░███████
       ░██░██   ░██   ░██       ░██
 ░███████ ░██   ░██   ░██ ░███████

                                                 ░██
                                                 ░██
 ░██████  ░███████  ░██████  ░████████  ░██████  ░██    ░██
      ░██░██             ░██ ░██    ░██      ░██ ░██   ░██
 ░███████ ░███████  ░███████ ░██    ░██ ░███████ ░███████
░██   ░██       ░██░██   ░██ ░██    ░██░██   ░██ ░██   ░██
 ░█████░██░███████  ░█████░██░██    ░██ ░█████░██░██    ░██
```
<!-- banner:end -->
<!-- prettier-ignore-end -->

🟩 leyyo
🟩 sms
🟩 asanak
🟩 iran
🟩 middle-east
🟩 http
🟩 experimental

🟦 typescript

🟥 x-be-component
🟥 x-mr-child

Stability: experimental, no stability promise yet.

# @leyyo/sms-asanak

The [Asanak](https://asanak.com) driver of the Leyyo SMS senders: the web service v2
(`POST /webservice/v2rest/sendsms`) of the Iranian provider through `HttpClient` of `@leyyo/http`,
without an SDK. It extends `SmsBase` of `@leyyo/sms`, so it has the same `send`, setup, health
check, metrics and errors as every SMS driver. The application attaches an http-client provider
(`@leyyo/http-fetch`, `@leyyo/http-axios`).

```ts
import { FetchProvider } from '@leyyo/http-fetch';
import { SMS_ASANAK_CONFIG, SmsAsanak } from '@leyyo/sms-asanak';

FetchProvider.create().client({ timeoutMs: 30_000 }).attach();
SmsAsanak.configure(SMS_ASANAK_CONFIG); // `main`, SMS_ASANAK_*
```

A verification code, through a template of the panel:

```ts
await sms.send({ to: '+989120000001', template: { id: '101', data: { code: '852596' } } });
```

| Option                  | `SMS_ASANAK_*`             | Default                 | What it is                                                                                                       |
| ----------------------- | -------------------------- | ----------------------- | ---------------------------------------------------------------------------------------------------------------- |
| `username`              | `USERNAME`                 | required                | the username of the web service                                                                                  |
| `password`              | `PASSWORD`                 | required                | the password of the web service; Asanak asks for a new one when it expires (error 1015)                          |
| `from`                  | `FROM`                     | none                    | the line of the texts that give none (`+9821...`, or 3 to 8 digits); a text needs one, a template does not       |
| `shouldSendToBlacklist` | `SHOULD_SEND_TO_BLACKLIST` | Asanak's: it sends      | `send_to_blacklist`: whether a number in the blacklist gets the message; set it `false` for advertising messages |
| `baseUrl`               | `BASE_URL`                 | `https://sms.asanak.ir` | the address of the web service: a proxy, a test                                                                  |
| `insecure`              | `INSECURE_REASON`          | none                    | `{ reason }`: the exception from the transport policy of `@leyyo/core` for an `http://` baseUrl off loopback     |
| `callTimeoutMs`         | `CALL_TIMEOUT_MS`          | 1 minute                | one send; also the client's limit; `0` for none                                                                  |
| `eager`                 | `EAGER`                    | off                     | open the connection at start, not on its first send; `SMS_EAGER` wins over it                                    |

An `http://` `baseUrl` off loopback is refused when the connection is attached, or at start for a
config (`leyyo.core.transport.refused`), not on its first call; `insecure: { reason }`
(`SMS_ASANAK_INSECURE_REASON`) or the trusted network of the deployment (`TRANSPORT_TRUSTED_HOSTS`)
lets it through; loopback needs neither.

`username`, `password` and `baseUrl` are sealed, `password` secret. Missing or empty credentials
stop the connect (`leyyo.sms.asanak.missing-credentials`). Asanak takes the credentials in the body
of every call; the driver never puts them in an address or an error. The client sends no correlation
id, no baggage and no `Authorization`. `connectTimeoutMs` is not used: opening makes no call.

> Written from the provider's documentation and not tried on a real account yet: send one real
> message before you rely on it.

## How it sends

- **Connect** makes no call. **`ping`** reads the credit (`getcredit`), which proves the credentials
  and sends nothing.
- **One recipient per call**, at most 4 at a time (`deliverEach`). `sendsms` also takes several
  numbers, but answers only a list of ids: it names no number, and the documentation promises
  neither its order nor what it holds for a number that was not taken.
- **A text** (`sendsms`), JSON body: `username`, `password`, `source`, `destination`, `message` and,
  when the option is set, `send_to_blacklist`.
- **A template** (`template`): `template_id` (its number in the panel) and `parameters`, an object of
  the names and values of `data`, as Asanak's own clients send it (`{}` without values). Asanak
  picks the line, so `from` is not sent.
- **Numbers**: Iranian mobile numbers only, sent in the national form (`09120000001`). The
  documentation shows no other number and does not say whether Asanak sends abroad.
- **Sender**: a line of the account, a number, sent as digits (`+982100000000` as `982100000000`).
  Give a longer one than 8 digits in E.164, with its `+98`.
- **Refused before the call** (`SmsInvalidError` with the `field`):

  | What                                                                                                        | `field`    |
  | ----------------------------------------------------------------------------------------------------------- | ---------- |
  | a text without a line, or with an alphanumeric sender                                                       | `from`     |
  | a number that is no Iranian mobile (`+989` and 9 digits)                                                    | `to`       |
  | a template whose id is no number                                                                            | `template` |
  | a `sendAt`: `scheduled` is a date and time (`YYYY-MM-DD HH:MM`) of which the docs do not name the time zone | `send-at`  |
  | a `validityMs`: the API has no validity                                                                     | `validity` |

- **Dropped**: `reference` and `tags`; the API has no field for them.
- **Answer**: the id in `data` is the `messageId`. An answer without one fails with
  `SmsProviderError` (`not-answered`) and leaves the recipient `unknown`: its message may have gone,
  so do not send it again blindly.
- **Parts and encoding**: the API has no field for the encoding, documents no longest text and
  answers no count, so `segments` is the count of the base.
- No retries (`docs/design.md`).

## Delivery reports

None: `report` is not supported. What Asanak pushes to an address of the application (`push`) are
received messages, not the state of sent ones; that is read by id (`msgstatus`), which the driver
does not do, and its status codes are not documented.

## Errors

The status code of the answer (`meta.status`) first, also in a `200`, then the HTTP status
(`classOfStatus` of the base; 402 and 412 as a quota). The code is the `reason` of the error and of
a refused recipient:

| Asanak code                                                                                                                                                                                      | Error                    |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------ |
| `1008` with the status 401 or the message "Username or Password is not valid.", `1012` (credentials), `1015` (the password must be renewed), `1002` (the line is not active); 401, 403           | `SmsAuthenticationError` |
| `1010` (destination)                                                                                                                                                                             | `SmsInvalidNumberError`  |
| `1008` (another parameter), `1001` (template not valid or active, or number in the blacklist), `1013` (no advertising messages at this hour), `1014` (the line may not send a link); another 4xx | `SmsRejectedError`       |
| `1005`, `1006` (credit), `1009` (daily limit), `429` (too many requests); 402, 412, 429                                                                                                          | `SmsQuotaError`          |
| 502, 503; not reached                                                                                                                                                                            | `SmsUnavailableError`    |
| 408, 504; the client's or the call's time limit                                                                                                                                                  | `SmsTimeoutError`        |
| `1004`, `500` (internal error, also with the status 400), another code in a `200`; another 5xx; an answer without a code or an id                                                                | `SmsProviderError`       |

An error of the credentials, the credit or the line stops the send: the recipients not tried yet are
`unsent`.

Relied on, read 2026-12-28: [Asanak's documentation](https://asanak.com/api-docs/sms/single) (in
Persian: the pages `single`, `multiple`, `scheduled-single`, `template-send`, `get-credit`, `push`
and `error-list`), its [Postman collection](https://documenter.getpostman.com/view/45759202/2sB2x3pZjU)
(the codes `1001`, `1012` and `500`) and its
[PHP client](https://github.com/Asanak-Team/php-sms-client) (the form of `parameters`). The clients
write the blacklist field as `send_to_black_list`; the driver follows the documentation.

## Tests

`smsSuite` and the driver's own checks run against a fake of the HTTP API on a local HTTP server
(`vitestKit.useHttpServer` of `@leyyo/test`) through `@leyyo/http-fetch`; no test reaches the
network. The Iranian numbers of the tests (`+98 912 000 00xx`, `+98 21 0000 0000`) are made up.

`test/live.test.ts` sends one real SMS when these are set, and is skipped otherwise; it prints no
value:

```sh
SMS_ASANAK_USERNAME=<the username of the web service> \
SMS_ASANAK_PASSWORD=<its password> \
SMS_ASANAK_FROM=<a line of the account, +9821...> \
SMS_ASANAK_TEST_TO=<the recipient, E.164> \
npx vitest run test/live.test.ts
```
