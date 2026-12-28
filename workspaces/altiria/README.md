<!-- prettier-ignore-start -->
<!-- banner:start -->
```text
 ░███████ ░█████████████  ░███████
░██       ░██   ░██   ░██░██
 ░███████ ░██   ░██   ░██ ░███████
       ░██░██   ░██   ░██       ░██
 ░███████ ░██   ░██   ░██ ░███████

          ░██   ░██   ░██        ░██
          ░██   ░██
 ░██████  ░██░████████░██░██░████░██ ░██████
      ░██ ░██   ░██   ░██░███    ░██      ░██
 ░███████ ░██   ░██   ░██░██     ░██ ░███████
░██   ░██ ░██   ░██   ░██░██     ░██░██   ░██
 ░█████░██░██    ░████░██░██     ░██ ░█████░██
```
<!-- banner:end -->
<!-- prettier-ignore-end -->

🟩 leyyo
🟩 sms
🟩 altiria
🟩 spain
🟩 latin-america
🟩 http
🟩 experimental

🟦 typescript

🟥 x-be-component
🟥 x-mr-child

Stability: experimental, no stability promise yet.

# @leyyo/sms-altiria

The [Altiria](https://www.altiria.com) driver of the Leyyo SMS senders: `POST /api/rest/sms` of its
REST API through `HttpClient` of `@leyyo/http`, without an SDK, with the API key of the account in
`X-Api-Key` or Basic authentication of its username and API password. It extends `SmsBase` of
`@leyyo/sms`, so it has the same `send`, setup, health check, metrics and errors as every SMS
driver. The application attaches an http-client provider (`@leyyo/http-fetch`,
`@leyyo/http-axios`).

```ts
import { FetchProvider } from '@leyyo/http-fetch';
import { SMS_ALTIRIA_CONFIG, SmsAltiria } from '@leyyo/sms-altiria';

FetchProvider.create().client({ timeoutMs: 30_000 }).attach();
SmsAltiria.configure(SMS_ALTIRIA_CONFIG); // `main`, SMS_ALTIRIA_*
```

With the options in code and delivery reports:

```ts
import { SmsAltiria } from '@leyyo/sms-altiria';

SmsAltiria.named('otp').configure({
  apiKey: process.env.ALTIRIA_KEY ?? '',
  from: 'Velo',
  callbackUrl: `https://hooks.velo.example/sms/altiria?secret=${process.env.ALTIRIA_HOOK ?? ''}`,
  reportSecret: process.env.ALTIRIA_HOOK, // letters and digits
});
```

| Option          | `SMS_ALTIRIA_*`   | Default                   | What it is                                                                                                   |
| --------------- | ----------------- | ------------------------- | ------------------------------------------------------------------------------------------------------------ |
| `apiKey`        | `API_KEY`         | none                      | the API key of the account ("Mi perfil"), sent as the header `X-Api-Key`                                     |
| `username`      | `USERNAME`        | none                      | the username of the account, the user of Basic; instead of `apiKey`                                          |
| `apiPassword`   | `API_PASSWORD`    | none                      | the API password of the account (menu "APIs"), not the password of the web login                             |
| `from`          | `FROM`            | none                      | the sender of the messages that give none; Altiria needs one                                                 |
| `callbackUrl`   | `CALLBACK_URL`    | none                      | the address of the delivery reports, with `?secret=<reportSecret>` and without a `%`                         |
| `reportSecret`  | `REPORT_SECRET`   | none                      | the secret of the address of the delivery reports (`?secret=`), checked by `report`                          |
| `baseUrl`       | `BASE_URL`        | `https://api.altiria.com` | the address of the API: a proxy, a test                                                                      |
| `insecure`      | `INSECURE_REASON` | none                      | `{ reason }`: the exception from the transport policy of `@leyyo/core` for an `http://` baseUrl off loopback |
| `callTimeoutMs` | `CALL_TIMEOUT_MS` | 1 minute                  | one send; also the client's limit; `0` for none                                                              |
| `eager`         | `EAGER`           | off                       | open the connection at start, not on its first send; `SMS_EAGER` wins over it                                |

An `http://` `baseUrl` off loopback is refused when the connection is attached, or at start for a
config (`leyyo.core.transport.refused`), not on its first call; `insecure: { reason }`
(`SMS_ALTIRIA_INSECURE_REASON`) or the trusted network of the deployment (`TRANSPORT_TRUSTED_HOSTS`)
lets it through; loopback needs neither.

`apiKey`, `username`, `apiPassword` and `baseUrl` are sealed; `apiKey`, `apiPassword`, `callbackUrl`
(it holds the secret) and `reportSecret` secret. The connect stops without a credential
(`leyyo.sms.altiria.missing-credentials`), with both kinds
(`leyyo.sms.altiria.two-credentials`) and with a `%` in `callbackUrl`
(`leyyo.sms.altiria.callback-escape`). The client sends no correlation id and no baggage.
`connectTimeoutMs` is not used: opening makes no call.

Altiria takes calls only from the addresses given in the account (code 112 from any other).

> Written from the provider's documentation and not tried on a real account yet: send one real
> message before you rely on it.

## How it sends

- **Connect** makes no call. **`ping`** reads the account (`GET /api/rest/account`), which proves
  the credentials and sends nothing.
- **One request per message**: `to` holds every recipient, the number without `+`. The docs give no
  limit of recipients, so the driver sets none.
- **JSON body**: `to`, `from` (a number without `+`), `message`, `encoding` (`utf-16` for a text
  that needs UCS-2, else `gsm`) and `parts` (the parts the base counts, as Altiria refuses a longer
  text with code 105), `scheduleDate` (`sendAt`) and `expirationDate` (`validityMs` after `sendAt`,
  or after now), both `YYYYMMDDHHMMSS` in UTC, rounded up to the second, and `notificationUrl`.
- **Refused before the call** (`SmsInvalidError` with the `field`):

  | What                                        | `field`    |
  | ------------------------------------------- | ---------- |
  | a `template`: the endpoint takes a text     | `template` |
  | no sender, in the message or the connection | `from`     |
  | a text of more than 15 parts                | `text`     |

- **Dropped**: `reference` and `tags`. Altiria takes tags only with a campaign name, and at most 10
  named campaigns a day.
- **Braces in a text are Altiria's**: `{UNSUB_URL}`, `{OTP_CODE}` and `{name}` (a custom field of
  the contact) are replaced by Altiria, and the docs give no way to escape them. The driver sends
  the text as it is; a text from outside should not carry them.
- **Answer**: a result per recipient, matched by its number (`to`), not by its position: `id` is the
  `messageId`, `parts` the `segments`, `error.code` the `reason` of a refused one. `sendingId` is
  the send's `batchId`. A recipient the answer leaves out is not accepted, with the reason
  `not-answered`: the docs don't say what it means, so look at its report before sending
  again. When no recipient was taken, the send fails with the class of the first code, or with
  `SmsProviderError` (the recipients `unknown`) when one of them has no result.
- No retries (`docs/design.md`).

## Delivery reports

`report` reads two forms, both checked by the secret of the address
(`SMS_ALTIRIA_REPORT_SECRET`), since Altiria signs none:

- **The GET of a message**, to `callbackUrl`: Altiria fills in the escapes of `notificationUrl`, so
  the driver adds `id=%i&phone=%P&status=%s` to the address. A `%` and a letter is an escape
  anywhere in the address, so `callbackUrl` holds no `%`: take a secret of letters and digits.
- **The form POST of the account's event notifications**, to an address Altiria sets up on request:
  `id`, `channel`, `event`. It has no number. Events of another channel, and events that say nothing
  about the delivery (`clicked`, `unsubscribed`, ...), are skipped.

The `messageId` is the `id` of the recipient's result. Altiria can name the part a report is about
(`%n`), so a long message may get a report per part, all with the same `messageId`. The dates of
both forms come without a time zone, so `at` is left out.

| `status` of the GET            | `event` of the POST | Status      |
| ------------------------------ | ------------------- | ----------- |
| `ACCEPTD`                      | `sent`              | `sent`      |
| `DELIVRD`                      | `delivered`         | `delivered` |
| `UNDELIV`, `DELETED`           | `undelivered`       | `failed`    |
| `EXPIRED`                      | `expired`           | `expired`   |
| `REJECTD`                      | `rejected`          | `rejected`  |
| `UNKNOWN`, `RECEIVED`, another |                     | `unknown`   |

## Errors

The `error.code` of the answer first (also in a `2xx`), then the status (`classOfStatus` of the
base):

| Altiria code                                                                                                                                 | Error                    |
| -------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------ |
| `103` (username or password), `112` (address not allowed); 401, 403                                                                          | `SmsAuthenticationError` |
| `102` (no valid recipients)                                                                                                                  | `SmsInvalidNumberError`  |
| `104`, `105` (text too long), `106`, `107`, `108`, `109`, `110`, `113`, `115` (sender not verified), `119`, `121`, `125`, `422`; another 4xx | `SmsRejectedError`       |
| `111` (no credits); 402, 429                                                                                                                 | `SmsQuotaError`          |
| 502, 503; not reached                                                                                                                        | `SmsUnavailableError`    |
| 408, 504; the client's or the call's time limit                                                                                              | `SmsTimeoutError`        |
| `101` (internal), another code in a `2xx`; another 5xx; an answer without results                                                            | `SmsProviderError`       |

Relied on: Altiria's [REST API documentation](https://apidocs.altiria.com/es/) (authentication, SMS,
event notifications, account, errors), which its
[SMS API page](https://www.altiria.com/api-envio-sms/) links as "REST Json", read 2026-12-28. What it
leaves open, and how the driver reads it:

- The page is the documentation of the platform behind Altiria (360nrs) and fills in the address of
  the API when it is opened from Altiria's domain: `https://api.altiria.com`.
- The older gateway (`www.altiria.net:8443/apirest/ws`, `credentials`, statuses such as `020`), which
  Altiria's client libraries on GitHub and npm (2022, 2023) still call, is another API with other
  credentials. The documentation page no longer describes it, and the driver does not call it.
- The form of the answer of `GET /api/rest/account` is not shown; `ping` takes any JSON object
  without an `error`.
- `RECEIVED` is listed as a status without a meaning: `unknown`.

## Tests

`smsSuite` and the driver's own checks run against a fake of the API on a local HTTP server
(`vitestKit.useHttpServer` of `@leyyo/test`) through `@leyyo/http-fetch`; no test reaches the
network.

`test/live.test.ts` sends one real SMS when these are set, and is skipped otherwise; it prints no
value:

```sh
SMS_ALTIRIA_API_KEY=<the API key of the account> \
SMS_ALTIRIA_FROM=<the sender> \
SMS_ALTIRIA_TEST_TO=<the recipient, E.164> \
npx vitest run test/live.test.ts
```

`SMS_ALTIRIA_USERNAME` and `SMS_ALTIRIA_API_PASSWORD` replace the key.
