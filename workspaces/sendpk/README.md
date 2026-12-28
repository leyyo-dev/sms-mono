<!-- prettier-ignore-start -->
<!-- banner:start -->
```text
 ░███████ ░█████████████  ░███████
░██       ░██   ░██   ░██░██
 ░███████ ░██   ░██   ░██ ░███████
       ░██░██   ░██   ░██       ░██
 ░███████ ░██   ░██   ░██ ░███████

                                     ░██          ░██
                                     ░██          ░██
 ░███████  ░███████ ░████████  ░████████░████████ ░██    ░██
░██       ░██    ░██░██    ░██░██    ░██░██    ░██░██   ░██
 ░███████ ░█████████░██    ░██░██    ░██░██    ░██░███████
       ░██░██       ░██    ░██░██   ░███░███   ░██░██   ░██
 ░███████  ░███████ ░██    ░██ ░█████░██░██░█████ ░██    ░██
                                        ░██
                                        ░██
```
<!-- banner:end -->
<!-- prettier-ignore-end -->

🟩 leyyo
🟩 sms
🟩 sendpk
🟩 pakistan
🟩 asia
🟩 http
🟩 experimental

🟦 typescript

🟥 x-be-component
🟥 x-mr-child

Stability: experimental, no stability promise yet.

# @leyyo/sms-sendpk

The [SendPK](https://sendpk.com) driver of the Leyyo SMS senders: the HTTP API (`/api/sms.php`) of
the Pakistani provider through `HttpClient` of `@leyyo/http`, without an SDK. It extends `SmsBase`
of `@leyyo/sms`, so it has the same `send`, setup, health check, metrics and errors as every SMS
driver. The application attaches an http-client provider (`@leyyo/http-fetch`,
`@leyyo/http-axios`).

```ts
import { FetchProvider } from '@leyyo/http-fetch';
import { SMS_SENDPK_CONFIG, SmsSendpk } from '@leyyo/sms-sendpk';

FetchProvider.create().client({ timeoutMs: 30_000 }).attach();
SmsSendpk.configure(SMS_SENDPK_CONFIG); // `main`, SMS_SENDPK_*
```

SendPK sends only templates it approved ("Fixed-SMS"), so every message has a `template`:

```ts
// The approved template 482: Hello #name#, your OTP code is #otp#
await sms.send({
  to: '+923000000001',
  template: { id: '482', data: { name: 'Aslam', otp: '1234' } },
});
```

| Option          | `SMS_SENDPK_*`    | Default              | What it is                                                                                                   |
| --------------- | ----------------- | -------------------- | ------------------------------------------------------------------------------------------------------------ |
| `apiKey`        | `API_KEY`         | required             | the API key of the account (Profile, API Key), sent in the body of every call                                |
| `from`          | `FROM`            | none                 | the approved sender ID of the messages that give none: a name or a short code (`8584`)                       |
| `unicode`       | `UNICODE`         | off                  | send every message as Unicode: for templates whose own wording is not Latin (see below)                      |
| `ported`        | `PORTED`          | off                  | `ported=1` on every message: SendPK looks up the real network of a ported number. A paid service             |
| `baseUrl`       | `BASE_URL`        | `https://sendpk.com` | the address of the API: a proxy, a test                                                                      |
| `insecure`      | `INSECURE_REASON` | none                 | `{ reason }`: the exception from the transport policy of `@leyyo/core` for an `http://` baseUrl off loopback |
| `callTimeoutMs` | `CALL_TIMEOUT_MS` | 1 minute             | one send; also the client's limit; `0` for none                                                              |
| `eager`         | `EAGER`           | off                  | open the connection at start, not on its first send; `SMS_EAGER` wins over it                                |

An `http://` `baseUrl` off loopback is refused when the connection is attached, or at start for a
config (`leyyo.core.transport.refused`), not on its first call; `insecure: { reason }`
(`SMS_SENDPK_INSECURE_REASON`) or the trusted network of the deployment
(`TRANSPORT_TRUSTED_HOSTS`) lets it through; loopback needs neither.

`apiKey` and `baseUrl` are sealed, `apiKey` secret. A missing or empty key stops the connect
(`leyyo.sms.sendpk.missing-credentials`). The client sends no correlation id, no baggage and no
`Authorization`. The key goes only in the body of a `POST`, never in the address, so it is in no
error, log line or access log. `connectTimeoutMs` is not used: opening makes no call.

SendPK takes only traffic of Pakistani companies, products and services; its terms forbid sending
on behalf of an international entity.

> Written from the provider's documentation and not tried on a real account yet: send one real
> message before you rely on it.

## How it sends

- **Connect** makes no call. **`ping`** reads the balance (`/api/balance.php`), which proves the
  key and sends nothing. SendPK answers the balance and an error code both as a bare number, so
  exactly `1` or `2` is read as the code of a refused key and any other number as a credit: an
  account with a balance of exactly 1 or 2 fails its `ping`.
- **One recipient per call**, at most 4 at a time (`deliverEach`). SendPK also takes a list of
  numbers, but then it drops the invalid ones without saying which and answers one id for all, so
  a dropped number would look accepted.
- **Form body**: `api_key`, `sender`, `mobile` (the number without `+`), `template_id`, `message`
  (the values of the template as JSON, `{}` without any), `type` and `ported`.
- **Unicode**: the driver sets `type=unicode` when a value of the template does not fit GSM-7. It
  never sees the wording of the template, so a connection for Urdu templates sets `unicode`.
- **Refused before the call** (`SmsInvalidError` with the `field`):

  | What                                         | `field`    |
  | -------------------------------------------- | ---------- |
  | a `text`: SendPK takes no free text any more | `text`     |
  | no sender, or a phone number as the sender   | `from`     |
  | a `sendAt`: the API sends at once            | `send-at`  |
  | a `validityMs`: the API has no validity      | `validity` |

- **Dropped**: `reference` and `tags`. `network` (which forces an operator) is not sent.
- **Answer**: `OK ID:29346` is an accepted message, `29346` its `messageId`. A code refuses the
  recipient or fails the send (see "Errors"). Any other answer, also `OK` without an id, fails with
  `SmsProviderError` and leaves the recipient `unknown`: its message may have gone, so do not send
  it again blindly.
- **Parts**: SendPK does not say them and the base cannot count a template, so there are no
  `segments`.
- No retries (`docs/design.md`).

## Delivery reports

None: `report` is not supported. SendPK calls no address; it only has a status to ask for
(`/api/delivery.php` with the id), whose answers its docs do not list, so the driver does not use
it.

## Errors

The code the answer starts with (`7`, `12:reason`) first, also in a `200`, then the status
(`classOfStatus` of the base). The `reason` is `sendpk-<code>`; the words next to a code stay in
`sensitive`:

| SendPK code                                                                                                                                       | Error                    |
| ------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------ |
| `1` (key not valid or expired, account disabled), `2` (no key); 401, 403                                                                          | `SmsAuthenticationError` |
| `5` (no recipient), `7` (recipient not valid)                                                                                                     | `SmsInvalidNumberError`  |
| `4` (no sender), `6` (no message), `9` (rejected), `12` (rejected, for the reason next to it: `ported` not available on the account); another 4xx | `SmsRejectedError`       |
| `8` (credit); 429                                                                                                                                 | `SmsQuotaError`          |
| 502, 503; not reached                                                                                                                             | `SmsUnavailableError`    |
| 408, 504; the client's or the call's time limit                                                                                                   | `SmsTimeoutError`        |
| another code (`3` is reserved); another 5xx; an answer without a code                                                                             | `SmsProviderError`       |

Relied on: the [SendPK API documentation](https://sendpk.com/api.php) ("Request Parameters",
"Response Format", "Status Codes", "Fixed / OTP SMS", "Check Balance") and its Postman collection,
read 2026-12-28. The docs show `balance.php` with a `GET` and say of every call that the key goes in
the query or the body of a `POST`; the driver uses the body. They give no limit of recipients and
no HTTP status of an error.

## Tests

`smsSuite` and the driver's own checks run against a fake of the HTTP API on a local HTTP server
(`vitestKit.useHttpServer` of `@leyyo/test`) through `@leyyo/http-fetch`; no test reaches the
network. The Pakistani numbers of the tests (`+92 300 000 00xx`) are made up.

`test/live.test.ts` sends one real SMS when these are set, and is skipped otherwise; it prints no
value:

```sh
SMS_SENDPK_API_KEY=<the API key of the account> \
SMS_SENDPK_FROM=<an approved sender ID> \
SMS_SENDPK_TEST_TEMPLATE=<the id of an approved template without variables> \
SMS_SENDPK_TEST_TO=<the recipient, E.164> \
npx vitest run test/live.test.ts
```
