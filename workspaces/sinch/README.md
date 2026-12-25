<!-- prettier-ignore-start -->
<!-- banner:start -->
```text
                                             ░██                    ░██
                                                                    ░██
 ░███████ ░█████████████  ░███████  ░███████ ░██░████████  ░███████ ░████████
░██       ░██   ░██   ░██░██░██████░██       ░██░██    ░██░██    ░██░██    ░██
 ░███████ ░██   ░██   ░██ ░███████  ░███████ ░██░██    ░██░██       ░██    ░██
       ░██░██   ░██   ░██       ░██       ░██░██░██    ░██░██    ░██░██    ░██
 ░███████ ░██   ░██   ░██ ░███████  ░███████ ░██░██    ░██ ░███████ ░██    ░██
```
<!-- banner:end -->
<!-- prettier-ignore-end -->

🟩 leyyo
🟩 sms
🟩 sinch
🟩 http
🟩 experimental

🟦 typescript

🟥 x-be-component
🟥 x-mr-child

Stability: experimental, no stability promise yet.

# @leyyo/sms-sinch

The [Sinch](https://sinch.com) driver of the Leyyo SMS senders: `POST
/xms/v1/{service_plan_id}/batches` of its SMS REST API through `HttpClient` of `@leyyo/http`,
without Sinch's SDK. It extends `SmsBase` of `@leyyo/sms`, so it has the same `send`, setup, health
check, metrics and errors as every SMS driver. The application attaches an http-client provider
(`@leyyo/http-fetch`, `@leyyo/http-axios`).

> Sinch put the standalone SMS REST API on end of sale on 15 April 2026: it serves existing
> integrations, and new ones are pointed to the SMS channel of the Conversation API. Projects
> created after that date cannot use access keys (OAuth 2.0) on it. `api: 'conversation'` sends
> through that channel with the same driver; see [The Conversation API](#the-conversation-api).

```ts
import { FetchProvider } from '@leyyo/http-fetch';
import { SMS_SINCH_CONFIG, SmsSinch } from '@leyyo/sms-sinch';

FetchProvider.create().client({ timeoutMs: 30_000 }).attach();
SmsSinch.configure(SMS_SINCH_CONFIG); // `main`, SMS_SINCH_*
```

| Option           | `SMS_SINCH_*`     | Default                               | What it is                                                                                                   |
| ---------------- | ----------------- | ------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| `api`            | `API`             | `sms`                                 | `sms` (the batches of the SMS REST API) or `conversation` (the SMS channel of the Conversation API)          |
| `appId`          | `APP_ID`          | none                                  | `conversation` only: the app that sends (`app_id`), with an SMS channel                                      |
| `webhookSecret`  | `WEBHOOK_SECRET`  | none                                  | `conversation` only: the secret of the webhook, with which Sinch signs its callbacks; checked by `report`    |
| `reportSecret`   | `REPORT_SECRET`   | none                                  | `sms` only: the secret in the address of the delivery reports (`?secret=`); checked by `report`              |
| `servicePlanId`  | `SERVICE_PLAN_ID` | none                                  | the service plan, a part of every address with an API token                                                  |
| `apiToken`       | `API_TOKEN`       | none                                  | the API token of the service plan, sent as `Bearer`                                                          |
| `projectId`      | `PROJECT_ID`      | none                                  | the project of an access key, a part of every address with OAuth 2.0                                         |
| `keyId`          | `KEY_ID`          | none                                  | the key id of the access key (the client of the grant)                                                       |
| `keySecret`      | `KEY_SECRET`      | none                                  | the key secret of the access key                                                                             |
| `region`         | `REGION`          | `us`                                  | `us`, `eu`, `au`, `br` or `ca`; OAuth 2.0 takes `us` and `eu` only                                           |
| `deliveryReport` | `DELIVERY_REPORT` | the plan's (`none`)                   | `none`, `summary`, `full`, `per_recipient`, `per_recipient_final`                                            |
| `callbackUrl`    | `CALLBACK_URL`    | the plan's                            | where Sinch posts the delivery reports                                                                       |
| `maxParts`       | `MAX_PARTS`       | none                                  | Sinch drops a text that takes more parts                                                                     |
| `baseUrl`        | `BASE_URL`        | the region's                          | the address of the API (a proxy, a test)                                                                     |
| `insecure`       | `INSECURE_REASON` | none                                  | `{ reason }`: the exception from the transport policy of `@leyyo/core` for an `http://` baseUrl off loopback |
| `tokenUrl`       | `TOKEN_URL`       | `https://auth.sinch.com/oauth2/token` | the token endpoint of OAuth 2.0 (a proxy, a test)                                                            |
| `from`           | `FROM`            | none                                  | the sender of the messages that give none                                                                    |
| `callTimeoutMs`  | `CALL_TIMEOUT_MS` | 1 minute                              | one send; also the client's limit; `0` for none                                                              |
| `eager`          | `EAGER`           | off                                   | open the connection at start, not on its first send; `SMS_EAGER` wins over it                                |

Since 2026-12-02 (common-1660) an `http://` `baseUrl` off loopback is refused when the connection is attached, or at start for a config (`leyyo.core.transport.refused`), not on its first call; `insecure: { reason }` (`SMS_SINCH_INSECURE_REASON`) or the trusted network of the deployment (`TRANSPORT_TRUSTED_HOSTS`) lets it through; loopback needs neither.

`servicePlanId`, `apiToken`, `projectId`, `keyId`, `keySecret`, `region`, `baseUrl` and `tokenUrl`
are sealed. Either `servicePlanId` with `apiToken`, or `projectId` with `keyId` and `keySecret`, is
required (`leyyo.sms.sinch.missing-credentials`); with both, the API token is used. A region Sinch
does not have, or OAuth 2.0 in `au`, `br` or `ca`, stops the connect
(`leyyo.sms.sinch.invalid-region`). The client sends no correlation id and no baggage.
`connectTimeoutMs` is not used: opening makes no call.

The package exports the addresses: `SMS_SINCH_BASE_URLS` (`https://{region}.sms.api.sinch.com`
per region), `SMS_SINCH_BASE_URL` (the US one), `SMS_SINCH_OAUTH_BASE_URLS`
(`https://zt.{us|eu}.sms.api.sinch.com`) and `SMS_SINCH_TOKEN_URL`.

## Authentication

- **API token** (the usual one): the token of the service plan goes as `Authorization: Bearer`
  (`tokenProvider` of `HttpClient`), the service plan in the address.
- **Access key** (OAuth 2.0): `oidcClientCredentials` of `@leyyo/http` posts
  `grant_type=client_credentials` to `https://auth.sinch.com/oauth2/token` with Basic of the key id
  and secret, keeps the token until shortly before `expires_in` (one hour) and shares one request
  among concurrent sends; the token goes as `Bearer` to `https://zt.{region}.sms.api.sinch.com`,
  the project in the address. A token endpoint that refuses the key is an
  `SmsAuthenticationError`.

**Behaviour change (2026-12-25):** reading the access token has the time limit of a call
(`callTimeoutMs`), and when it fails the recipients are `unsent`, no longer `unknown`: no message
left yet, so sending again is safe (sms-t1119).

## How it sends

- **Connect** makes no call, and `ping` only checks that the connection is open.
- **One batch** carries every recipient (`to`, up to 1,000): one call per message.
- **Batch**: `type: 'mt_text'`, `to` (E.164 with `+`), `from` (the message's or the connection's
  sender; without one, the plan's default originator), `body`, `send_at` (ISO 8601),
  `expire_at` (`sendAt`, or now, plus `validityMs`), `client_reference` (the `reference`),
  `delivery_report`, `callback_url` and `max_number_of_message_parts` from the options.
- **Refused before the call** (`SmsInvalidError` with the `field`):

  | What                                                                                         | `field`    |
  | -------------------------------------------------------------------------------------------- | ---------- |
  | a `template`: a text batch has no provider templates (its `parameters` fill the text itself) | `template` |
  | more than 1,000 recipients                                                                   | `to`       |
  | a text over 2,000 characters                                                                 | `text`     |
  | a `validityMs` above 3 days (`expire_at` is at most 3 days after `send_at`)                  | `validity` |

- **Dropped**: `tags` (a batch keeps none). A `reference` over 2,048 characters is refused by Sinch
  (400).
- **Answer**: `201` with the batch; its `id` is the message's `messageId` (`batchId`). Sinch gives
  no status or id per recipient, so every recipient is accepted, with the base's count of parts.
- A text with `${name}` is a parameterized body for Sinch; without `parameters` it is expected to
  go as written (not verified).
- No retries (`docs/design.md`).

## Delivery reports

`report` reads the recipient delivery reports (`delivery_report: per_recipient` or
`per_recipient_final`), checked by the secret of their address: give Sinch the callback address
with `?secret=<reportSecret>` (`SMS_SINCH_REPORT_SECRET`), since Sinch signs no report. The
`messageId` is the `batch_id` (as `send` answers); `Dispatched` is `sent`, `Aborted`, `Cancelled`
and `Deleted` are `failed`; `code` is the reason, `operator_status_at` (else `at`) the time. A batch
report gives none.

## The Conversation API

`api: 'conversation'` (`SMS_SINCH_API=conversation`) sends through the SMS channel of the
Conversation API, `POST /v1/projects/{project_id}/messages:send`, where Sinch points new projects.
Nothing changes for a connection without `api`.

```ts
SmsSinch.configure({
  api: 'conversation',
  appId: '01VELOAPP00000000000000000',
  projectId: 'velo-project',
  keyId: 'velo-key',
  keySecret: env.keySecret,
  region: 'eu', // the region the app was created in
  webhookSecret: env.webhookSecret,
  from: 'Velo',
}).attach();
```

- **Setup**: `appId`, `projectId`, `keyId` and `keySecret` are required
  (`leyyo.sms.sinch.missing-conversation-credentials`); the API token of a service plan is of the
  SMS REST API only. The region is `us`, `eu` or `br`
  (`leyyo.sms.sinch.invalid-conversation-region`) and must be the one the app was created in; the
  address is `https://{region}.conversation.api.sinch.com` (`SMS_SINCH_CONVERSATION_BASE_URLS`).
  Another `api` is `leyyo.sms.sinch.invalid-api`. `api`, `appId` and `webhookSecret` are sealed.
- **Token**: the OAuth 2.0 token of the access key, through `oidcClientCredentials` as above.
- **One call per recipient** (`deliverEach`, 4 at a time): a message of the Conversation API has
  one recipient, and each answers its own `message_id`, the `messageId` of the recipient and of its
  delivery receipt.
- **Body**: `app_id`, `recipient.identified_by.channel_identities: [{ channel: 'SMS', identity }]`
  (the number in E.164), `message.text_message.text`, `channel_priority_order: ['SMS']` (never
  another channel of the app), `channel_properties` with `SMS_SENDER` (the sender; without one, the
  default originator of the SMS channel) and `SMS_MAX_NUMBER_OF_MESSAGE_PARTS` (`maxParts`),
  `callback_url` (`callbackUrl`), and `message_metadata` (the `reference`, which comes back as
  `metadata` of the delivery receipt; dropped over 1,024 characters). `deliveryReport` is of the
  batches only: the app's webhook decides what is posted.
- **Refused before the call** (`SmsInvalidError` with the `field`):

  | What                                                                                                | `field`    |
  | --------------------------------------------------------------------------------------------------- | ---------- |
  | a `template`: the omni-channel templates of the Conversation API are not mapped                     | `template` |
  | a `sendAt`: `messages:send` has no send time                                                        | `send-at`  |
  | a `validityMs`: `ttl` goes only to the channels that support it, and the docs do not say SMS is one | `validity` |

- **Dropped**: `tags`.
- **Errors** (`{ error: { code, message, status, details } }`), by the status: 400
  `SmsRejectedError`; 401 and 403 `SmsAuthenticationError`, but a 403 naming
  `BILLING_CREDIT_LIMIT_BREACHED` is an `SmsQuotaError`; 404 (the app is not of the project, or not
  of the region called) `SmsAuthenticationError`; 429 `SmsQuotaError`; 503 `SmsUnavailableError`;
  500, 501 and an answer without a `message_id` `SmsProviderError`. `error.status`
  (`INVALID_ARGUMENT`) is the `reason`. A refused recipient leaves the others of the send accepted.
- **Delivery reports**: `report` reads the callbacks of a webhook of the app (trigger
  `MESSAGE_DELIVERY`) that has a `secret`, the `webhookSecret` (`SMS_SINCH_WEBHOOK_SECRET`); with
  `callbackUrl`, the secret is `secret_for_overridden_callback_urls` of the app.
  `x-sinch-webhook-signature` is the base64 HMAC-SHA256 of `{raw body}.{nonce}.{timestamp}` (the
  headers `x-sinch-webhook-signature-nonce` and `-timestamp`), compared in constant time; a
  callback without the headers, with another signature or another algorithm is refused
  (`SmsReportSignatureError`), no secret at all is `leyyo.sms.sinch.no-webhook-secret`. A delivery
  receipt (`message_delivery_report`) of the SMS channel is one report: `message_id` the
  `messageId`, `channel_identity.identity` the recipient, `event_time` the time, `reason.code`
  (`RECIPIENT_NOT_REACHABLE`) the reason; `DELIVERED` is `delivered`, `FAILED` `failed` (the two
  the SMS channel reports), `QUEUED_ON_CHANNEL` `queued`. Any other callback is checked and gives
  no report. The docs give no tolerance for the timestamp, so an old callback is not refused: drop
  a repeat by its nonce.

Relied on, read 2026-12-19:

- [Conversation API](https://developers.sinch.com/docs/conversation/api-reference/conversation)
  and [its OpenAPI document](https://developers.sinch.com/_bundle/docs/conversation/api-reference/conversation.yaml):
  the hosts of `us`, `eu` and `br` (the app's region), OAuth 2.0 with the access key at
  `https://auth.sinch.com/oauth2/token`, the error body, the statuses 400 to 503.
- [Send a message](https://developers.sinch.com/docs/conversation/api-reference/conversation/messages/messages_sendmessage):
  `POST /v1/projects/{project_id}/messages:send`, `app_id`, `recipient`, `message`,
  `channel_priority_order`, `channel_properties`, `callback_url`, `message_metadata` (up to 1,024
  characters), `ttl` ("passed to channels which support it"), no send time; the answer
  `{ message_id, accepted_time }`.
- [SMS channel properties](https://developers.sinch.com/docs/conversation/channel-support/sms/properties)
  and [message support](https://developers.sinch.com/docs/conversation/channel-support/sms/message-support):
  `SMS_SENDER`, `SMS_MAX_NUMBER_OF_MESSAGE_PARTS`; the receipts `DELIVERED` and `FAILED` and their
  callback.
- [Callbacks](https://developers.sinch.com/docs/conversation/callbacks): the four signature
  headers, the signed data, the delivery statuses and reason codes. Its sample (secret, nonce,
  timestamp, body and signature) verifies with the driver; it was checked by hand and is not in the
  tests, since its body holds an address of a real domain.
- [SMS REST API migration guide](https://developers.sinch.com/docs/sms/migration-guide/overview):
  the end of sale, and the batch fields as `messages:send` fields.

Still missing there: whether the SMS channel honours `ttl` (so a validity is refused), a tolerance
for the callback timestamp, and a send time.

## Errors

The `code` of Sinch's answer (`{ code, text }`) first, then the status (`classOfStatus` of the
base):

| Sinch `code`                                                                                                                                  | Error                    |
| --------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------ |
| `blocked_account`; 401 (a wrong token, an expired OAuth token), another 403; a refused access key                                             | `SmsAuthenticationError` |
| `illegal_number_type` (a number type the region does not take)                                                                                | `SmsInvalidNumberError`  |
| `syntax_constraint_violation`, `syntax_invalid_json`, `syntax_invalid_parameter_format`, `missing_callback_url`, `unknown_group`; another 4xx | `SmsRejectedError`       |
| 429 (too many outstanding requests)                                                                                                           | `SmsQuotaError`          |
| 502, 503; Sinch not reached                                                                                                                   | `SmsUnavailableError`    |
| 408, 504; the client's or the call's time limit                                                                                               | `SmsTimeoutError`        |
| 500, another 5xx; an answer without an `id`; a token answer without a token                                                                   | `SmsProviderError`       |

Relied on: [Send](https://developers.sinch.com/docs/sms/api-reference/sms/batches/sendsms) and
[the OpenAPI document of the SMS API](https://developers.sinch.com/_bundle/docs/sms/api-reference/sms.json?download)
(regions, `to` 1 to 1,000, `body` up to 2,000, `expire_at` at most 3 days after `send_at`,
`client_reference` and `callback_url` up to 2,048, `delivery_report` values, the `201` batch),
[status codes](https://developers.sinch.com/docs/sms/api-reference/status-codes),
[rate limits](https://developers.sinch.com/docs/sms/resources/message-info/rate-limits),
[OAuth 2.0](https://developers.sinch.com/docs/identity-access-management/authenticate/oauth2) and
[the SMS SDK for Node.js](https://www.npmjs.com/package/@sinch/sms) (the `zt.{region}` hosts and
`/xms/v1/{projectId}` for OAuth 2.0, US and Europe only), read 2026-11-21.

## Verification

`SmsVerifySinch` (`@leyyo/sms-sinch/verify`) is the driver of the
[Sinch Verification API](https://developers.sinch.com/docs/verification/api-reference/verification)
for the verification area of `@leyyo/sms` (`@leyyo/sms/verify`): Sinch makes the one-time code,
sends it, keeps it and checks it; the application never sees it. It calls
`https://verification.api.sinch.com/verification/v1` through `HttpClient` of `@leyyo/http`,
without the SDK, and is a connection of its own (the pool `smsVerifies`), beside the SMS
connection: it needs a Verification application of the Sinch dashboard (its key and secret), not
a service plan.

```ts
import { FetchProvider } from '@leyyo/http-fetch';
import { SMS_VERIFY_SINCH_CONFIG, SmsVerifySinch } from '@leyyo/sms-sinch/verify';

FetchProvider.create().client({ timeoutMs: 30_000 }).attach();
const verify = SmsVerifySinch.configure(SMS_VERIFY_SINCH_CONFIG).attach(); // `main`, SMS_VERIFY_SINCH_*

const { verificationId } = await verify.sendCode({ to: '+44 7700 900123', locale: 'en-GB' });
// Later, with what the user typed:
const { isApproved, status } = await verify.checkCode({ verificationId, code: '123456' });
```

| Option              | `SMS_VERIFY_SINCH_*` | Default                              | What it is                                                                                                   |
| ------------------- | -------------------- | ------------------------------------ | ------------------------------------------------------------------------------------------------------------ |
| `applicationKey`    | `APPLICATION_KEY`    | required                             | the key of the Verification application                                                                      |
| `applicationSecret` | `APPLICATION_SECRET` | required                             | its secret, base64 as the dashboard shows it                                                                 |
| `auth`              | `AUTH`               | `signed`                             | `signed` (an application signed request) or `basic` (Basic authentication)                                   |
| `baseUrl`           | `BASE_URL`           | `https://verification.api.sinch.com` | the address of the API (a proxy, a test)                                                                     |
| `emailTemplate`     | `EMAIL_TEMPLATE`     | none                                 | the Mailgun template of an e-mail code (`emailOptions.templateName`); it turns the `email` channel on        |
| `emailFrom`         | `EMAIL_FROM`         | none                                 | the sender of an e-mail code (`emailOptions.from`), for an application with its own Mailgun account          |
| `insecure`          | `INSECURE_REASON`    | none                                 | `{ reason }`: the exception from the transport policy of `@leyyo/core` for an `http://` baseUrl off loopback |
| `callTimeoutMs`     | `CALL_TIMEOUT_MS`    | 1 minute                             | one call; also the client's limit; `0` for none                                                              |
| `eager`             | `EAGER`              | off                                  | open the connection at start, not on its first call; `SMS_VERIFY_EAGER` wins over it                         |

The key, the secret, `auth` and `baseUrl` are sealed. A missing key or secret
(`leyyo.sms.sinch.verify-missing-credentials`), another `auth`
(`leyyo.sms.sinch.verify-invalid-auth`), a secret that is not base64 with `signed`
(`leyyo.sms.sinch.verify-invalid-secret`) and a template name over 51 characters
(`leyyo.sms.sinch.verify-invalid-email-template`) stop the connect. The length and kind of the
code, its lifetime and the SMS texts are settings of the application at Sinch. The client sends no
correlation id and no baggage, and never sends a start or a report again (a retry would send a
second code or use up a try). Connect makes no call, and `ping` only checks that the connection
is open: the API has no cheap read.

- **Authentication**: Sinch advises application signed requests for production and Basic
  authentication for prototyping only, so `signed` is the default. Every request then carries
  `x-timestamp` (ISO 8601, UTC; Sinch refuses one more than 10 minutes off, so the clock of the
  machine matters) and `Authorization: Application {key}:{signature}`, the base64 HMAC-SHA256,
  keyed with the base64-decoded secret, of the verb, the base64 MD5 of the body, the content type
  (`application/json; charset=UTF-8`), `x-timestamp:{value}` and the path
  (`/verification/v1/verifications...`), one per line. It is made with `node:crypto` through the
  `signer` of `HttpClient`, again for every try. `basic` sends `Basic` of the key and the secret.
- **Channels**: `sms`, `voice` (Sinch's `callout`: a call that reads the code) and, with an
  `emailTemplate`, `email` (in Private Preview at Sinch; the account manager turns it on).
  Sinch's `flashcall` (the "code" is the caller's number, not one a user types), `seamless` (data
  verification) and `whatsapp` are not channels of the area.
- **`sendCode`**: `POST /verification/v1/verifications` with
  `{ identity: { type: 'number', endpoint }, method }` (`type: 'email'` and
  `emailOptions.templateName` for an e-mail). `locale` goes as `Accept-Language` for an SMS and as
  `calloutOptions.speech.locale` for a call; Sinch takes the call's options in a signed request
  only, so a `locale` of a call with `basic` is refused (`SmsVerifyInvalidError`, `locale`), and so
  is the `locale` of an e-mail: its template decides the language. The `verificationId` is the
  method and the `id` of the answer, `sms:1087388`: a report must name its method, and the id
  alone does not tell it. No number and no code is in it.
- **`checkCode`**: `PUT /verification/v1/verifications/id/{id}` with
  `{ method, [method]: { code } }`:

  | Sinch                                                              | `status`                 |
  | ------------------------------------------------------------------ | ------------------------ |
  | `SUCCESSFUL`                                                       | `approved`               |
  | `PENDING`                                                          | `pending`                |
  | the reason `Expired`                                               | `expired`                |
  | `DENIED`, `ABORTED`, `ERROR`; `FAIL` for a reason but the code     | `failed`                 |
  | `FAIL` with `Invalid code`; the error 40003                        | read from Sinch, below   |
  | 404 (40400); an id that is not `sms:`, `callout:` or `email:` + id | `SmsVerifyNotFoundError` |
  | anything else, no `status`                                         | `SmsVerifyProviderError` |

  Sinch's documents name two answers for a wrong code, a report with `FAIL` and `Invalid code`
  and the error 40003 ("Invalid identity or code", which is also its answer for a verification
  that was never started), and do not say whether the verification takes another code after it.
  So for both the driver reads the verification (`GET /verification/v1/verifications/id/{id}`)
  and answers where it stands: `pending` while it is `PENDING`, `expired`, `failed`; one that is
  `SUCCESSFUL` already (verified before) or unknown there too is `SmsVerifyNotFoundError`. A
  wrong code never throws. An id that is not of this driver is `SmsVerifyNotFoundError` without a
  call.

- **Errors**, the `errorCode` of Sinch's answer first (it is the `reason` of the error), then the
  status (`classOfStatus` of the base):

  | Sinch `errorCode`                                                                                                                                               | Error                          |
  | --------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------ |
  | 401 (40100 the header, 40101 `x-timestamp`, 40102 the signature, 40104, 40107); another 403                                                                     | `SmsVerifyAuthenticationError` |
  | 40200 (not enough credit); 429 (42900 the rate, 42901 the same number too quickly)                                                                              | `SmsVerifyQuotaError`          |
  | 40300 (a blacklisted or unserved destination), 40303 (denied by a callback or the anti-fraud rules); another 4xx (40001, 40003 of a start, 40900, 42200, 42201) | `SmsVerifyRejectedError`       |
  | 404 of a check                                                                                                                                                  | `SmsVerifyNotFoundError`       |
  | 502, 503 (50300); Sinch not reached                                                                                                                             | `SmsVerifyUnavailableError`    |
  | 408, 504; the client's or the call's time limit                                                                                                                 | `SmsVerifyTimeoutError`        |
  | 50301 (Sinch's configuration of the account), another 5xx (50000); a 404 of `sendCode`; an answer without an `id` or a known `status`                           | `SmsVerifyProviderError`       |

- **Not built**: the other fields of a start (`reference`, `custom`, `smsOptions.codeType` and
  `expiry`, `emailOptions.templateParameters` and `codeType`), the report and the status by
  identity or by reference, the methods `flashcall`, `seamless` and `whatsapp`, public
  authentication, and the callbacks (the Verification Request, Result and SMS Delivered events
  and their signature). `verify.native` is the `HttpClient` for them. Sinch's documents do not
  say how many codes a verification takes, how long one lives by default, the format of its id,
  or which HTTP status a report of a verification that ended answers; nothing is built on a guess
  of them.

Relied on: [the Verification API](https://developers.sinch.com/docs/verification/api-reference/verification.md)
and [its OpenAPI file](https://developers.sinch.com/_bundle/docs/verification/api-reference/verification.yaml)
(the paths, the start and report bodies per method, `Accept-Language`, `calloutOptions`,
`emailOptions`, the statuses and their reasons),
[Authentication](https://developers.sinch.com/docs/verification/api-reference/authentication.md),
[Application Signed Request](https://developers.sinch.com/docs/verification/api-reference/authentication/application-signed-request.md),
[Basic Authentication](https://developers.sinch.com/docs/verification/api-reference/authentication/basic-authentication.md),
[the error reference](https://developers.sinch.com/docs/verification/api-reference/errors.md) and
[Sinch's SDK for Node.js](https://github.com/sinch/sinch-sdk-node) (its signature helper and the
test vector of a request without a body), read 2026-12-19.

## Tests

`smsSuite` and the driver's own checks run against a fake of the batches API, of `messages:send`
and of the token endpoint on a local HTTP server (`vitestKit.useHttpServer` of `@leyyo/test`) through
`@leyyo/http-fetch`; no test reaches the network.

`smsVerifySuite` and the checks of the verification driver run the same way against a fake of the
Verification API (`test/fake-verify-api.ts`), which checks the signature of what it received.

`test/live.test.ts` sends one real SMS when these are set, and is skipped otherwise; it prints no
value:

```sh
SMS_SINCH_SERVICE_PLAN_ID=<service plan id> \
SMS_SINCH_API_TOKEN=<API token> \
SMS_SINCH_REGION=<us, eu, au, br or ca> \
SMS_SINCH_FROM=<a number or sender id of the plan> \
SMS_SINCH_TEST_TO=<the recipient, E.164> \
npx vitest run test/live.test.ts
```

`SMS_SINCH_PROJECT_ID` with `SMS_SINCH_KEY_ID` and `SMS_SINCH_KEY_SECRET` may stand for the
service plan and its token; `SMS_SINCH_FROM` may be left out when the plan has a default
originator.
