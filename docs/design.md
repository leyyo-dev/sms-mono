# Design

SMS senders of the Leyyo platform: the HTTP APIs of SMS providers and the messaging services of
the clouds, in the same shape as the other leyyo data-source repos (`dsr`) and as leyyo/email-mono:
a named connection set up with `.configure(...)`, opened on its first send (at start when it is
eager) and closed by the lifecycle, in a pool and in DI, with a health check, metrics and mapped errors. Decided 2026-11-21.

## Packages

| Folder                      | Package                     | Class               | Library                                    | State |
| --------------------------- | --------------------------- | ------------------- | ------------------------------------------ | ----- |
| `workspaces/base`           | `@leyyo/sms`                | `SmsBase`           | none                                       | built |
| `workspaces/twilio`         | `@leyyo/sms-twilio`         | `SmsTwilio`         | `HttpClient` (no SDK)                      | built |
| `workspaces/vonage`         | `@leyyo/sms-vonage`         | `SmsVonage`         | `HttpClient` (no SDK)                      | built |
| `workspaces/plivo`          | `@leyyo/sms-plivo`          | `SmsPlivo`          | `HttpClient` (no SDK)                      | built |
| `workspaces/telnyx`         | `@leyyo/sms-telnyx`         | `SmsTelnyx`         | `HttpClient` (no SDK)                      | built |
| `workspaces/sinch`          | `@leyyo/sms-sinch`          | `SmsSinch`          | `HttpClient` (no SDK)                      | built |
| `workspaces/clicksend`      | `@leyyo/sms-clicksend`      | `SmsClicksend`      | `HttpClient` (no SDK)                      | built |
| `workspaces/infobip`        | `@leyyo/sms-infobip`        | `SmsInfobip`        | `HttpClient` (no SDK)                      | built |
| `workspaces/aws`            | `@leyyo/sms-aws`            | `SmsAws`            | `@aws-sdk/client-pinpoint-sms-voice-v2`    | built |
| `workspaces/acs`            | `@leyyo/sms-acs`            | `SmsAcs`            | `HttpClient`, `azureHmacSigner`            | built |
| `workspaces/alibaba`        | `@leyyo/sms-alibaba`        | `SmsAlibaba`        | `HttpClient`, `alibabaCloudSigner`         | built |
| `workspaces/tencent`        | `@leyyo/sms-tencent`        | `SmsTencent`        | `HttpClient`, `tencentCloudSigner`         | built |
| `workspaces/huawei`         | `@leyyo/sms-huawei`         | `SmsHuawei`         | `HttpClient`, `huaweiWsseSigner`           | built |
| `workspaces/netgsm`         | `@leyyo/sms-netgsm`         | `SmsNetgsm`         | `HttpClient`                               | built |
| `workspaces/iletimerkezi`   | `@leyyo/sms-iletimerkezi`   | `SmsIletimerkezi`   | `HttpClient`                               | built |
| `workspaces/verimor`        | `@leyyo/sms-verimor`        | `SmsVerimor`        | `HttpClient`                               | built |
| `workspaces/mutlucell`      | `@leyyo/sms-mutlucell`      | `SmsMutlucell`      | `HttpClient` (XML built without a library) | built |
| `workspaces/mobildev`       | `@leyyo/sms-mobildev`       | `SmsMobildev`       | `HttpClient` (XML built without a library) | built |
| `workspaces/clickatell`     | `@leyyo/sms-clickatell`     | `SmsClickatell`     | `HttpClient` (no SDK)                      | built |
| `workspaces/smsto`          | `@leyyo/sms-smsto`          | `SmsSmsto`          | `HttpClient` (no SDK)                      | built |
| `workspaces/smsapi`         | `@leyyo/sms-smsapi`         | `SmsSmsapi`         | `HttpClient` (no SDK)                      | built |
| `workspaces/mocean`         | `@leyyo/sms-mocean`         | `SmsMocean`         | `HttpClient` (no SDK)                      | built |
| `workspaces/msg91`          | `@leyyo/sms-msg91`          | `SmsMsg91`          | `HttpClient` (no SDK)                      | built |
| `workspaces/ovh`            | `@leyyo/sms-ovh`            | `SmsOvh`            | `HttpClient`, its own `X-Ovh-*` signer     | built |
| `workspaces/smsfactor`      | `@leyyo/sms-smsfactor`      | `SmsSmsfactor`      | `HttpClient` (no SDK)                      | built |
| `workspaces/websms`         | `@leyyo/sms-websms`         | `SmsWebsms`         | `HttpClient` (no SDK)                      | built |
| `workspaces/cellsynt`       | `@leyyo/sms-cellsynt`       | `SmsCellsynt`       | `HttpClient` (no SDK)                      | built |
| `workspaces/cm`             | `@leyyo/sms-cm`             | `SmsCm`             | `HttpClient` (no SDK)                      | built |
| `workspaces/textmagic`      | `@leyyo/sms-textmagic`      | `SmsTextmagic`      | `HttpClient` (no SDK)                      | built |
| `workspaces/bandwidth`      | `@leyyo/sms-bandwidth`      | `SmsBandwidth`      | `HttpClient`, `oidcClientCredentials`      | built |
| `workspaces/messente`       | `@leyyo/sms-messente`       | `SmsMessente`       | `HttpClient`, `@leyyo/webhook-signature`   | built |
| `workspaces/smsru`          | `@leyyo/sms-smsru`          | `SmsSmsru`          | `HttpClient` (no SDK)                      | built |
| `workspaces/kaleyra`        | `@leyyo/sms-kaleyra`        | `SmsKaleyra`        | `HttpClient` (no SDK)                      | built |
| `workspaces/octopush`       | `@leyyo/sms-octopush`       | `SmsOctopush`       | `HttpClient` (no SDK)                      | built |
| `workspaces/mitto`          | `@leyyo/sms-mitto`          | `SmsMitto`          | `HttpClient` (no SDK)                      | built |
| `workspaces/seven`          | `@leyyo/sms-seven`          | `SmsSeven`          | `HttpClient`, `@leyyo/webhook-signature`   | built |
| `workspaces/esms`           | `@leyyo/sms-esms`           | `SmsEsms`           | `HttpClient` (no SDK)                      | built |
| `workspaces/spirius`        | `@leyyo/sms-spirius`        | `SmsSpirius`        | `HttpClient` (no SDK)                      | built |
| `workspaces/bulksmsnigeria` | `@leyyo/sms-bulksmsnigeria` | `SmsBulksmsnigeria` | `HttpClient` (no SDK)                      | built |
| `workspaces/dexatel`        | `@leyyo/sms-dexatel`        | `SmsDexatel`        | `HttpClient` (no SDK)                      | built |
| `workspaces/tyntec`         | `@leyyo/sms-tyntec`         | `SmsTyntec`         | `HttpClient` (no SDK)                      | built |
| `workspaces/smsglobal`      | `@leyyo/sms-smsglobal`      | `SmsSmsglobal`      | `HttpClient`, its own MAC signer           | built |
| `workspaces/skebby`         | `@leyyo/sms-skebby`         | `SmsSkebby`         | `HttpClient` (no SDK)                      | built |
| `workspaces/gatewayapi`     | `@leyyo/sms-gatewayapi`     | `SmsGatewayapi`     | `HttpClient`, `@leyyo/webhook-signature`   | built |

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
  off) and `eager` (off). Each driver has its own config class (`SMS_{DRIVER}_*`); the base has
  `SmsConfig` (`SMS_CONFIG`) for the area's one key, `SMS_EAGER`, which wins over a connection's
  `eager`.
- Errors, one class each: `SmsUnavailableError` (503, the only one that marks an optional
  connection down), `SmsAuthenticationError` (500), `SmsQuotaError` (429), `SmsTimeoutError`
  (504), `SmsRejectedError` (422), `SmsInvalidNumberError` (422), `SmsInvalidError` (400) and
  `SmsProviderError` (502). `classOfStatus(status)` maps HTTP statuses after the provider's codes.
- Metrics: `sms_sent_total{connection, outcome}`, `sms_send_duration_seconds{connection, outcome}`
  and `sms_segments_total{connection}`.
- `SmsMemory` (`prv.6.8`) keeps what it was asked to send and can refuse numbers, fail the next
  send or every open; it opens at start unless `eager: false`; `smsSuite` of `@leyyo/sms-testing` (a test-only package: a dev dependency, with Vitest) is the behaviour every driver must pass.

- `@leyyo/sms/notification` is the SMS channel of the notifications of `@leyyo/entity`
  (entity-970, 2026-12-18): a subpath of the base, like `/delayed`, with `@leyyo/entity` an
  optional peer of which it imports only types, so no package of its own. It rethrows every
  failed send, so the delivery stays in the outbox and is parked after its tries; it never drops
  one, as a dropped notification is lost without a trace.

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
   first error is thrown, so a send to one number fails with its real class. An error of `send`
   says what became of each recipient (2026-12-02, common-1597, review 2 16c-01): `accepted`,
   `refused`, `unknown` (a timeout, a 5xx, a connection broken once made, a call still running)
   and `unsent`, the numbers in `sensitive['recipients']`, the counts in `params.recipients`.
   `deliverEach` lets the calls on their way end before it throws, so they are known. The error
   keeps its class (and so its effect on the connection); the contract of `send` is unchanged.
   `SmsSendJob` (16c-02) tries a send again only when nothing may have gone; after a send that
   failed halfway it schedules the `unsent` in a job of their own and parks itself with
   `SmsUncertainSendError` (422) when some are `unknown`.
7. **Segments in the base** (2026-11-21): `smsSegmentTool.of(text)` counts GSM-7 with the
   extension table (160 / 153) and UCS-2 (70 / 67, surrogate pairs whole). The provider's own count
   wins where it answers one (Twilio, Vonage, Telnyx, Tencent, ClickSend, Infobip, Alibaba's
   texts). With `{ shift: 'turkish' }` it counts the Turkish single shift table (155 / 149), and a
   driver whose provider sends that way sets `shiftTable` (Netgsm, Verimor, Mutlucell; sms-11,
   2026-12-17); the locking shift table takes no other character, so it is not counted.
8. **`reference` and tags are dropped, the rest refused** (2026-11-21): what only helps the
   caller's bookkeeping (a reference, tags) is dropped by a driver that cannot carry it, as
   email-mono drops tags; what changes what the recipient gets or when (`sendAt`, `validityMs`,
   `template`, `text`, the sender) is refused with `SmsInvalidError` before the call. `smsSuite`
   takes the refused fields (`refuses`) and checks each one.
9. **No retries** (2026-11-21): a send that failed may have been delivered and costs money twice;
   no driver retries, and the SDKs run one attempt. ACS gets repeatability ids per recipient,
   which only guard a resend lower in the stack.
10. **`HttpClient` first** (2026-11-21, changed 2026-11-22), as decision 15 of leyyo/email-mono:
    Twilio, Vonage, Plivo, ClickSend and Infobip use Basic; Telnyx and Sinch a bearer token; Netgsm
    a bearer token from its own login; İletimerkezi, Verimor, Mutlucell and Mobildev carry the
    credentials in the body. The schemes that sign the request go through the `signer` of
    `HttpClient` (`@leyyo/http` 2.0.23) and `@leyyo/http-signers` 0.1.0: Tencent (TC3-HMAC-SHA256),
    ACS (HMAC-SHA256 of the access key; Entra ID stays a bearer token through `tokenProvider`, from
    `@leyyo/cloud-azure` since 2026-11-22),
    Alibaba (ACS3-HMAC-SHA256) and Huawei (X-WSSE). Only AWS keeps its SDK (SigV4, with the
    credentials of `@leyyo/cloud-aws`: keys, profile, role, web identity, else the SDK's chain).
    The drivers that dropped an SDK lost its native client, so their
    native client is `HttpClient` (Alibaba: one per action, as ACS3 signs the action in a header).
11. **The Authorization finding for SMS** (2026-11-21): Infobip's API key goes only as
    `Authorization: App <key>`, so the driver uses Basic (username and password; OAuth needs
    `client_secret_post`, which `oidcClientCredentials` lacks); Bird's legacy MessageBird API takes
    only `AccessKey <key>` (its new platform takes `Bearer`); Huawei Cloud MSGSMS takes only WSSE
    or AK/SK signatures in `Authorization` and its Node SDK has no send operation; Alibaba's
    HMAC-SHA1 RPC signature (V2) is marked discontinued and its successor (V3) signs in
    `Authorization`. The request signer of `HttpClient` (decision 10) now serves Huawei, Alibaba V3,
    Tencent and ACS, and since 2026-12-16 Infobip's API key (`apiKey`, beside Basic); Bird's legacy
    API is not moved yet.
12. **No call at connect without a free one** (2026-11-21, decision 11 of email-mono): only
    İletimerkezi (`get-balance`), Mutlucell and Mobildev (their credit queries) have a free call
    every sending account may make, so only they ping the provider; ACS with Entra ID takes its
    token at connect and at `ping`, as email-acs; Netgsm logs in when the first send needs a token;
    the others make no call, and a wrong key shows at the first send.
13. **Delivery reports and OTP are not in the base** (2026-11-21): every provider posts its own
    report shape and signs it its own way, and the verification APIs (Twilio Verify, Vonage
    Verify) keep the code at the provider; both are `docs/todo.md` of leyyo/common-mono items, not half-built here.
14. **Every signature checked against the vendor's own code** (2026-11-22): before a driver left
    its SDK, the signer of `@leyyo/http-signers` was run next to the SDK's own signing code on the
    same request, key and time, and gave the identical header: Tencent `Sign.sign3` of
    `tencentcloud-sdk-nodejs-common` 4.1.220, ACS `createCommunicationAccessKeyCredentialPolicy` of
    `@azure/communication-common` 2.5.0, Alibaba `getAuthorization` of `@alicloud/openapi-util`
    0.3.3 (what `@alicloud/openapi-client` calls for V3, with a form body). Each driver keeps that
    vector as a test (`tc3-vector`, `hmac-vector`, `acs3-vector`), so a change of the signer that
    breaks the provider fails here. Alibaba's ACS3 takes the parameters of an RPC API in a form
    body (`x-acs-content-sha256` the SHA-256 of the body, `content-type` signed), as Alibaba's V3
    page says and the SDK does for `formData`; the form keeps a `SendSms` to 1,000 numbers out of
    the URL. `RegionId` is gone with the RPC signature: the address names the region.
15. **Huawei's PasswordDigest is the base64 of the raw SHA-256** (2026-11-22): `PasswordDigest` =
    Base64(SHA-256(Nonce + Created + App Secret)), `Created` in UTC (`YYYY-MM-DDTHH:MM:SSZ`), the
    nonce a UUID without dashes. Huawei's own samples disagree: the Java
    (<https://support.huaweicloud.com/intl/en-us/devg-msgsms/sms_04_0002.html>), Node.js
    (`sms_04_0008`) and Go (`sms_04_0012`) samples encode the raw digest, the Python (`sms_04_0004`),
    PHP (`sms_04_0003`) and C# (`sms_04_0005`) samples the hex text of it, and the example header of
    the X-WSSE reference (`api-msgsms/sms_05_0046`) decodes to hex text; the reference's formula
    itself does not say which. The driver follows `huaweiWsseSigner`, which follows the Java,
    Node.js and Go samples; both forms come from Huawei, so neither is ruled out by the documents.
    Not checked on an account yet: the live test answers `E000105` (invalid digest) if Huawei
    wants the hex form, and then `huaweiWsseSigner` of leyyo/http-mono needs that form as an option
    (`docs/todo.md` of leyyo/common-mono). Read 2026-11-22.
16. **Huawei's channel number is an option, not `from`** (2026-11-22): `from` of `batchSendSms` is
    the channel number of the signature (`csms12345678`, `isms...`), which is no sender kind of the
    base (decision 4: an alphanumeric id has at most 11 characters). So it is `channel` of the
    connection, and a message with a `from` is refused.
17. **A driver lists the extra characters of a sender id** (2026-11-22): the base takes letters
    `A-Z` / `a-z`, digits and spaces in an alphanumeric sender id, and each driver adds what its
    provider is known to take in `senderChars` (`.` for a header registered as `VELO A.S`), with
    the source in its README; a driver without a source lists nothing. The base checks the union,
    so a sender the provider would refuse fails before the call, and a `from` of the options at
    start. The application cannot widen the list: what a provider takes is the driver's
    knowledge. `smsSuite` sends one listed character through every driver and expects one that is
    not listed refused.
18. **A connection opens on its first send** (2026-11-27, `dsr.3.8`): `SmsHost` reads the config
    of every connection and checks its `from` at bootstrap, so a wrong value still stops the start,
    but the connection opens (its driver makes its client and loads its library) only on its first
    send or ping, through `connections` of `@leyyo/core`; concurrent first sends share one open,
    and a message that fails its checks never opens it. A provider that a process never uses costs
    nothing at start; a secret the provider refuses shows on the first send, as decision 12 says
    of the drivers without a free call. Its health check is `UP` with `{ connection: 'idle' }`
    until then. `eager` (`.configure({ eager: true })`, `SMS_<DRIVER>_EAGER`) opens it at
    bootstrap, and `SMS_EAGER` sets it for every SMS connection, over both; `SmsMemory` is eager
    unless told otherwise (`static defaultEager`), as it loads nothing. An SMS connection is
    outbound (`static direction = 'outbound'`): delivery reports come through the HTTP server
    (`@leyyo/sms-http`), so there is no listener key, and an inbound user on it is
    `leyyo.core.connections.inbound-on-outbound`. AWS loads its SDK in `open`
    (`await import(...)`), so importing `@leyyo/sms-aws` loads none of it.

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
- **Huawei Cloud MSGSMS**: `POST /sms/batchSendSms/v1`, a form, X-WSSE of the App Key and App
  Secret, templates only, up to 500 numbers, the channel number as the sender, a status per
  number; the reference goes as `extend`.
- **Netgsm**: its API v3 (`ext-api.netgsm.com.tr/sms/v3/send`) with a token of `/auth/v3/token`,
  kept until 5 minutes before it expires, one login for concurrent sends; not
  `oidcClientCredentials`, since the login is no OAuth grant.
  A template goes to `/sms/v3/send/template` (2026-12-18, sms-13), one entry per recipient,
  at most 20; its id is a number.
- **İletimerkezi**: `POST /v1/send-sms/json`, the key and its hash in the body, İYS options.
- **Verimor**: `POST /v2/send.json`, the credentials in the body, the campaign id as plain text.
- **Mutlucell**: the XML gateway (`smsgw-ws/sndblkex`), escaped by hand (its only REST API is for
  İYS consents); the answer is plain text (`$id#credits` or an error number), so no XML parser.
- **Mobildev**: the XML API (`xmlapi.mobildev.com`, `MainmsgBody` with `Action` 0), the user name
  and password as elements, one number per call (the separator of a list in `Numbers` is not
  documented), the answer plain text (`ID: <id>` or a two-digit code); its newer JSON API signs
  every request (`X-Signature`, HMAC-SHA256) but is documented inconsistently, so it is not used.
- **Clickatell** (sms-328): the One API, `POST /v1/message`, the integration's API key as it is
  in `Authorization` (the client's `signer`), one message per recipient, at most 100 a request;
  the older SMS Gateway takes no new accounts. `ping` reads `GET /v1/balance`.
- **SMS.to** (sms-330): `POST /sms/send`, Bearer; only a send to one number answers a
  `message_id`, so one number per call; a scheduled send goes as one personalized call with a
  `campaign_id`. Errors carry only a text, mapped by it, then by status.
- **SMSAPI** (sms-332): `POST /sms.do`, a form with `format=json`, an OAuth token as Bearer;
  `api.smsapi.com` by default, `api.smsapi.pl` for Polish accounts; an id, parts and error per
  number. `ping` is `GET /profile`.
- **MoceanSMS** (sms-338): `POST /rest/2/sms`, a form, a token as Bearer or the key and secret in
  the form (never both), at most 500 numbers, a status per number.
- **MSG91** (sms-339): the Flow API (`POST /api/v5/flow`, `authkey` header), approved DLT
  templates only, so texts and validity are refused; one request id for the whole send.
- **OVHcloud** (sms-341): `POST /sms/{serviceName}/jobs` on the regional API (eu, ca, us); every
  request signed by the client's `signer` (`$1$` and SHA-1 of the secret, consumer key, method,
  URL, body and timestamp joined by `+`), the timestamp on the API's clock from `GET /auth/time`.
- **SMSFactor** (sms-347): `POST /send`, Bearer; the answer counts filtered numbers without naming
  them, so one campaign per number; `ping` is `GET /credits`.
- **websms** (sms-354): `POST /rest/smsmessaging/text`, a token as Bearer or Basic; a 200 for
  success and failure alike, told apart by `statusCode`; one `transferId` per request, no
  scheduling.
- **Cellsynt** (sms-357): `POST /sms.php`, a form so the password stays out of URLs; the answer is
  plain text (`OK: <ids>` or `Error: <text>`); one number per call, as the answer to a list is
  not documented.
- **CM.com** (sms-358): `POST /v1.0/message`, `X-CM-PRODUCTTOKEN`, `allowedChannels: ['SMS']`;
  the answer has no id of its own, so the driver sends a fresh reference as the `messageId`, the
  key of its reports.
- **Textmagic** (sms-365): `POST /api/v2/messages`, `X-TM-Username` and `X-TM-Key` (the client's
  `signer`); only a send to one number answers a `messageId`, so one number per call; a scheduled
  send is one call answered by `scheduleId`. No codes of its own: a 400 naming `phones` is an
  invalid number, else the status.
- **Bandwidth** (sms-368): `POST /api/v2/users/{accountId}/messages` with `applicationId`; OAuth
  2.0 client credentials only (`oidcClientCredentials`), since Bandwidth turned off its API users
  (Basic) on 2026-12-02; several numbers in `to` make a group MMS, so one number per call.
- **Messente** (sms-378): `POST /v1/omnimessage` with a single `sms` channel entry, so it never
  falls back to another channel; Basic; one recipient per omnimessage. Reports are signed:
  `X-Messente-Signature`, HMAC-SHA256 of the raw body keyed with the API password
  (`@leyyo/webhook-signature`).
- **SMS.ru** (sms-381): `POST /sms/send`, a form with `api_id` and `json=1` (the key never in a
  URL), up to 100 numbers, a status per number; `ping` is the free `POST /auth/check`. Its
  callback format is not documented publicly; it was read from existing handlers.
- **Kaleyra** (sms-382): `POST /v1/{SID}/messages` on the account's pod (sg, in, eu), `api-key`
  header; templates only on the Indian pod; reports through callback profiles.
- **Octopush** (sms-393): `POST /v1/public/sms-campaign/send`, `api-login` and `api-key` headers,
  one campaign per message, at most 500 numbers; the ticket is the id, no id per number.
- **Mitto** (sms-396): `POST /sms`, `X-Mitto-API-Key`, calls only from allowed IPs; one number per
  call, as its bulk answer does not say whose ids it gives; `responseCode` other than 0 is an
  error, also in a 200.
- **seven.io** (sms-408, formerly Sms77): `POST /api/sms`, a form, `X-Api-Key`; return codes 100
  and 101 per message. Webhooks are signed (`X-Signature` over timestamp, nonce, method, URL and
  the MD5 of the body), checked with a 30-second window and each nonce once.
- **eSMS** (sms-335, Vietnam): `SendMultipleMessage_V4_post_json`, the API key and secret key in
  the JSON body, a registered brand name; `CodeResult` 100 is success. Callbacks are unsigned and
  checked by the secret of their address.
- **Spirius** (sms-399, Sweden): `POST /v1/sms/mt/send`, Basic of the API account, at most 50
  numbers; the `transactionId` keys the JSON status webhooks, checked by the secret of their
  address.
- **BulkSMSNigeria** (sms-380): `POST /api/v2/sms`, Bearer; one unsigned JSON callback per
  recipient once final, checked by the secret of its address; `BSNG-*` codes mapped first.
- **Dexatel** (sms-412): `POST /v1/messages`, SMS channel only, `X-Dexatel-Key`; reports of a
  `DELIVERY` webhook signed in `X-Dexatel-Signature` (HMAC-SHA256 of the body, keyed with the
  webhook's secret).
- **tyntec** (sms-370): `POST /messaging/v1/sms`, `apikey` header, a sender required; reports are
  the message status posted to `callbackUrl`, checked by the secret of its address.
- **SMSGlobal** (sms-397): `POST /v2/sms` with its MAC authentication (HMAC-SHA256 over the
  timestamp, nonce, method, path, host and port) computed by the client's `signer`; receipts go to
  `notifyUrl`, checked by the secret of its address.
- **Skebby** (sms-373): `POST /API/v1.0/REST/sms` with the `user_key` and `Access_token` of
  `GET /token` (no expiry) given in the options, so the password never leaves the setup; reports
  to the callback address set in its panel, checked by its secret.
- **GatewayAPI** (sms-398): the Mobile Messaging API (`POST /mobile/multi`) on
  `messaging.gatewayapi.com` or `.eu`, `Authorization: Token <token>`; the legacy `/rest/mtsms`,
  which GatewayAPI deprecates, is not used. Webhook events are signed (`Signature: v1=<hex>`,
  HMAC-SHA256 of the body; `@leyyo/webhook-signature`).
- Not built: Clockwork SMS (sms-329), merged into TextAnywhere in April 2021, its site redirects
  there; WhatsApp Business (sms-333) waits for a decision whether it belongs here.
- Not built either (checked 2026-12-18): shut down or merged (Textlocal India and UK, Zipwhip,
  Pswin into LINK Mobility, Smstrade into CM.com, Hoiio, Smsgateway.me, Upsidewireless), domains
  gone or reused (Alfa-cell, Livesms, Ozioma, Sendsms247, Vsms, Dsms, Msg360, Ra, Jolis, the
  Ooredoo one, Smss, BearSMS), and no public HTTP API (Global Voice, Thesmsworld, Yamamah, Qsms,
  Proovl, Mimsms, Torpedos, Instant Alerts, Aobox).
- The Turkish drivers choose the operators' Turkish character set when the text fits it, and say
  that the base counts Turkish letters as UCS-2.
