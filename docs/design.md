# Design

SMS senders of the Leyyo platform: the HTTP APIs of SMS providers and the messaging services of
the clouds, in the same shape as the other leyyo data-source repos (`dsr`) and as leyyo/email-mono:
a named connection set up with `.configure(...)`, opened and closed by the lifecycle, in a pool and
in DI, with a health check, metrics and mapped errors. Decided 2026-11-21.

## Packages

| Folder                    | Package                   | Class             | Library                                    | State |
| ------------------------- | ------------------------- | ----------------- | ------------------------------------------ | ----- |
| `workspaces/base`         | `@leyyo/sms`              | `SmsBase`         | none                                       | built |
| `workspaces/twilio`       | `@leyyo/sms-twilio`       | `SmsTwilio`       | `HttpClient` (no SDK)                      | built |
| `workspaces/vonage`       | `@leyyo/sms-vonage`       | `SmsVonage`       | `HttpClient` (no SDK)                      | built |
| `workspaces/plivo`        | `@leyyo/sms-plivo`        | `SmsPlivo`        | `HttpClient` (no SDK)                      | built |
| `workspaces/telnyx`       | `@leyyo/sms-telnyx`       | `SmsTelnyx`       | `HttpClient` (no SDK)                      | built |
| `workspaces/sinch`        | `@leyyo/sms-sinch`        | `SmsSinch`        | `HttpClient` (no SDK)                      | built |
| `workspaces/clicksend`    | `@leyyo/sms-clicksend`    | `SmsClicksend`    | `HttpClient` (no SDK)                      | built |
| `workspaces/infobip`      | `@leyyo/sms-infobip`      | `SmsInfobip`      | `HttpClient` (no SDK)                      | built |
| `workspaces/aws`          | `@leyyo/sms-aws`          | `SmsAws`          | `@aws-sdk/client-pinpoint-sms-voice-v2`    | built |
| `workspaces/acs`          | `@leyyo/sms-acs`          | `SmsAcs`          | `@azure/core-rest-pipeline` (no SMS SDK)   | built |
| `workspaces/alibaba`      | `@leyyo/sms-alibaba`      | `SmsAlibaba`      | `HttpClient` (no SDK)                      | built |
| `workspaces/tencent`      | `@leyyo/sms-tencent`      | `SmsTencent`      | `tencentcloud-sdk-nodejs-sms`              | built |
| `workspaces/netgsm`       | `@leyyo/sms-netgsm`       | `SmsNetgsm`       | `HttpClient`                               | built |
| `workspaces/iletimerkezi` | `@leyyo/sms-iletimerkezi` | `SmsIletimerkezi` | `HttpClient`                               | built |
| `workspaces/verimor`      | `@leyyo/sms-verimor`      | `SmsVerimor`      | `HttpClient`                               | built |
| `workspaces/mutlucell`    | `@leyyo/sms-mutlucell`    | `SmsMutlucell`    | `HttpClient` (XML built without a library) | built |
| `workspaces/mobildev`     | `@leyyo/sms-mobildev`     | `SmsMobildev`     | `HttpClient` (XML built without a library) | built |

## The base

- `SmsBase<N, O, C>` has one operation, `send(message)`, besides `connect`, `close` and `ping`,
  like `EmailBase`: every provider does the same thing, so the operation lives in the base and a
  driver only delivers.
- `send` checks the message and builds a `WireSms` before the driver sees it: the numbers in E.164
  (separators removed, once each, in order), the sender with its kind, the text with its count, or
  the template. An invalid message (`SmsInvalidError`, 400, with the `field`) never reaches a
  provider, never costs money and never changes the state of the connection.
- The driver implements `open`, `disconnect`, `deliver(native, wire, signal)`, `errorClassOf` and
  optionally `pingServer`; `deliver` answers `SmsDelivery` (`results` per recipient, `batchId`).
  The base turns it into `SmsSent` (`messageId`, `results`, `accepted`, `refused`).
- The options every driver shares: `from`, `connectTimeoutMs`, `callTimeoutMs` (1 minute, `0`
  off). There is no config class in the base; each driver has its own (`SMS_{DRIVER}_*`).
- Errors, one class each: `SmsUnavailableError` (503, the only one that marks an optional
  connection down), `SmsAuthenticationError` (500), `SmsQuotaError` (429), `SmsTimeoutError`
  (504), `SmsRejectedError` (422), `SmsInvalidNumberError` (422), `SmsInvalidError` (400) and
  `SmsProviderError` (502). `classOfStatus(status)` maps HTTP statuses after the provider's codes.
- Metrics: `sms_sent_total{connection, outcome}`, `sms_send_duration_seconds{connection, outcome}`
  and `sms_segments_total{connection}`.
- `SmsMemory` (`prv.6.8`) keeps what it was asked to send and can refuse numbers, fail the next
  send or every open; `smsSuite` under `/testing` is the behaviour every driver must pass.

## Decisions

1. **SMS is a data-source area** (2026-11-21, `prv.6.1`): named connections (`main`, `otp`,
   `marketing`), several providers side by side (a Turkish operator for local numbers, Twilio for
   the rest), not one provider of the application. The pool is `smses` (`sqls`, `caches`, ...).
2. **The message** (2026-11-21): `to` (one or a list), exactly one of `text` and `template`,
   `from`, `reference`, `sendAt`, `validityMs`, `tags`: what most providers share. Left out:
   flash messages (a class-0 SMS; Vonage, Infobip and Sinch have it, the networks often drop it),
   MMS and media, a per-message encoding choice (the base decides from the text; a driver may
   offer an option), message types such as transactional or promotional (an option of the
   drivers that have one: AWS, Alibaba, the Turkish İYS flags).
3. **Numbers in E.164 only** (2026-11-21): a national number (`05321234567`) is refused; the base
   does not guess a country. Spaces, `-`, `.` and parentheses are removed. A driver converts to
   its provider's form (without `+`, `90...`, `00...`).
4. **The sender has a kind** (2026-11-21): alphanumeric (1 to 11 characters, a letter among
   them), a phone number in E.164 or a short code (3 to 8 digits); which kind works where is the
   provider's and the country's business. A message without `from` and a connection without one
   go from the provider's default (a Messaging Service, a pool, the account's header) where it
   has one; a driver whose provider needs one refuses `from`.
5. **Templates** (2026-11-21): `template: { id, data? }`, exclusive with `text`, like the
   template work of leyyo/email-mono. Alibaba Cloud's `SendSms` and Tencent Cloud send only
   templates; Tencent's variables are numbered, so its `data` keys are `1`, `2`, ... A driver
   whose provider has no templates refuses `template`; one that has only templates refuses `text`.
6. **Results per recipient** (2026-11-21): a provider may take some recipients and refuse others
   (an unreachable number, a recipient who sent STOP), so `send` answers a result per recipient
   (`isAccepted`, `messageId`, `segments`, `reason`) and fails only when none was accepted
   (`SmsRejectedError`) or the whole call failed. A driver whose provider takes one number per
   call uses `deliverEach`: four calls at a time, a refused number a refused result, any other
   error stops the send (the numbers sent before it were sent), and when every number fails the
   first error is thrown, so a send to one number fails with its real class.
7. **Segments in the base** (2026-11-21): `smsSegmentTool.of(text)` counts GSM-7 with the
   extension table (160 / 153) and UCS-2 (70 / 67, surrogate pairs whole). The provider's own count
   wins where it answers one (Twilio, Vonage, Telnyx, Tencent, ClickSend, Infobip, Alibaba's
   texts). National language shift tables are not counted (todo).
8. **`reference` and tags are dropped, the rest refused** (2026-11-21): what only helps the
   caller's bookkeeping (a reference, tags) is dropped by a driver that cannot carry it, as
   email-mono drops tags; what changes what the recipient gets or when (`sendAt`, `validityMs`,
   `template`, `text`, the sender) is refused with `SmsInvalidError` before the call. `smsSuite`
   takes the refused fields (`refuses`) and checks each one.
9. **No retries** (2026-11-21): a send that failed may have been delivered and costs money twice;
   no driver retries, and the SDKs run one attempt. ACS gets repeatability ids per recipient,
   which only guard a resend lower in the stack.
10. **`HttpClient` first, the vendor's layer only for a signature in `Authorization`** (2026-11-21),
    as decision 15 of leyyo/email-mono: `HttpClient` writes `Authorization` only as `Bearer`
    (`tokenProvider`) or `Basic` (`basicAuth`). Twilio, Vonage, Plivo, ClickSend and Infobip use
    Basic; Telnyx and Sinch a bearer token; Netgsm a bearer token from its own login; İletimerkezi,
    Verimor, Mutlucell and Mobildev carry the credentials in the body; Alibaba's RPC signature is a
    parameter. AWS (SigV4) takes its SDK, Tencent (TC3) its SDK, ACS (HMAC of the access key) the
    pipeline of the Azure SDK, without `@azure/communication-sms` (its default pipeline retries
    three times).
11. **The Authorization finding for SMS** (2026-11-21): Infobip's API key goes only as
    `Authorization: App <key>`, so the driver uses Basic (username and password; OAuth needs
    `client_secret_post`, which `oidcClientCredentials` lacks); Bird's legacy MessageBird API takes
    only `AccessKey <key>` (its new platform takes `Bearer`); Huawei Cloud MSGSMS takes only WSSE
    or AK/SK signatures in `Authorization` and its Node SDK has no send operation; Alibaba's
    HMAC-SHA1 RPC signature (V2) is marked discontinued and its successor (V3) signs in
    `Authorization`. A request signer of `HttpClient` (a hook that gets the method, the URL, the
    headers and the body and returns headers, `Authorization` included) would serve all of them;
    that is a change of leyyo/http-mono (`docs/todo.md`).
12. **No call at connect without a free one** (2026-11-21, decision 11 of email-mono): only
    İletimerkezi (`get-balance`), Mutlucell and Mobildev (their credit queries) have a free call
    every sending account may make, so only they ping the provider; ACS with Entra ID takes its
    token at connect and at `ping`, as email-acs; Netgsm logs in when the first send needs a token;
    the others make no call, and a wrong key shows at the first send.
13. **Delivery reports and OTP are not in the base** (2026-11-21): every provider posts its own
    report shape and signs it its own way, and the verification APIs (Twilio Verify, Vonage
    Verify) keep the code at the provider; both are `docs/todo.md` items, not half-built here.

## Drivers

Each driver's README has its options, how it sends, what it refuses and drops, its errors, the
documents it relied on and its live test. In short:

- **Twilio**: `POST .../Messages.json`, a form, one number per call; `sendAt` needs a Messaging
  Service and 15 minutes to 35 days.
- **Vonage**: the SMS API (`rest.nexmo.com/sms/json`, still supported; the Messages API answers no
  part count), Basic of the key and secret, one number per call, `type=unicode` from the count;
  the status of every part (`"0"` ok) mapped. Signed requests are a todo item.
- **Plivo**: `POST /v1/Account/{auth_id}/Message/`, one number per call (the order of bulk uuids is
  not documented), Powerpack as the default sender.
- **Telnyx**: `POST /v2/messages`, Bearer, one number per call, `send_at` 5 minutes to 5 days.
- **Sinch**: one batch for all numbers, Bearer of the API token or OAuth of a project key
  (`oidcClientCredentials`); the standalone SMS API is on end of sale since 2026-04-15.
- **ClickSend**: one call, a message object per number, a status per number.
- **Infobip**: `POST /sms/3/messages`, Basic, one message with every destination, a status per
  number; the base URL is the account's own.
- **AWS End User Messaging SMS**: `SendTextMessage`, one number per call, `Context` from the
  reference and the tags; Amazon SNS `Publish` is not used (it hands SMS to End User Messaging and
  lacks configuration sets and `Context`).
- **ACS**: `POST /sms?api-version=2026-01-23`, up to 100 numbers, a result per number; `tag` is the
  reference, else the first tag.
- **Alibaba Cloud**: a template through `SendSms` (2017-05-25, up to 1,000 numbers, `BizId`), a text
  through `SendMessageToGlobe` (2018-05-01, outside the Chinese mainland, one number per call).
- **Tencent Cloud**: `SendSms` (2021-01-11), templates only, up to 200 numbers, `Fee` as the parts.
- **Netgsm**: its API v3 (`ext-api.netgsm.com.tr/sms/v3/send`) with a token of `/auth/v3/token`,
  kept until 5 minutes before it expires, one login for concurrent sends; not
  `oidcClientCredentials`, since the login is no OAuth grant.
- **İletimerkezi**: `POST /v1/send-sms/json`, the key and its hash in the body, İYS options.
- **Verimor**: `POST /v2/send.json`, the credentials in the body, the campaign id as plain text.
- **Mutlucell**: the XML gateway (`smsgw-ws/sndblkex`), escaped by hand (its only REST API is for
  İYS consents); the answer is plain text (`$id#credits` or an error number), so no XML parser.
- **Mobildev**: the XML API (`xmlapi.mobildev.com`, `MainmsgBody` with `Action` 0), the user name
  and password as elements, one number per call (the separator of a list in `Numbers` is not
  documented), the answer plain text (`ID: <id>` or a two-digit code); its newer JSON API signs
  every request (`X-Signature`, HMAC-SHA256) but is documented inconsistently, so it is not used.
- The Turkish drivers choose the operators' Turkish character set when the text fits it, and say
  that the base counts Turkish letters as UCS-2.
