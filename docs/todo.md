# Todo

## Future providers (2026-11-21)

- [2][np] Add a Google Cloud driver once Google offers a general SMS send service. Today: none;
  Identity Platform / Firebase `accounts.sendVerificationCode` sends only sign-in codes whose text
  cannot be set. Checked 2026-11-21.
- [3][low] Add a Yandex Cloud driver for Cloud Notification Service SMS (GA in Q2 2026): its
  SNS-compatible `Publish` at `https://notifications.yandexcloud.net/` (`PhoneNumber` in E.164,
  Russian numbers only, `MessageAttributes` `AWS.SNS.SMS.SenderID` and `AWS.SNS.SMS.SMSType`),
  with an IAM token as Bearer (`tokenProvider`, refreshed) or static keys with SigV4 through
  `@aws-sdk/client-sns` and its endpoint; a sandbox sends only to verified numbers, an own sender
  takes 2 to 4 weeks to register. Checked 2026-11-21.
- [4][low] Add a Bird driver (`@leyyo/sms-bird`) on the Bird platform
  (`https://{us1|eu1}.platform.bird.com/v1/sms/messages` or `/v1/sms/batches`, `Authorization:
Bearer bk_...` through `tokenProvider`; `id` and `segments.count` in the answer), not on the
  legacy MessageBird API (`rest.messagebird.com/messages`, `Authorization: AccessKey <key>` only,
  which `HttpClient` cannot send; `messagebird` npm 4.0.1 unmaintained since 2023-01). Checked
  2026-11-21.
- [5][low] Add the SMS channel of the Sinch Conversation API: Sinch put its standalone SMS REST
  API (the driver's) on end of sale on 2026-04-15; new projects are pointed to the Conversation
  API.

## The HTTP client (2026-11-21)

- [8][low] Add `client_secret_post` to `oidcClientCredentials` of `@leyyo/http`, so
  `@leyyo/sms-infobip` can take an OAuth token (`POST /auth/1/oauth2/token` takes the client id and
  secret in the form body).

## Features (2026-11-21)

- [9][low] Add delivery reports: a parser per driver that turns the provider's webhook (Twilio's
  status callback, Vonage's DLR, Infobip's report, ...) into one `SmsReport` (`messageId`, `to`,
  a status literal such as `delivered`, `failed`, `expired`, the provider's reason, the time), with
  the provider's signature check (`X-Twilio-Signature`, Vonage's signed webhooks), and a route
  helper for leyyo/server-mono.
- [10][low] Add verification (OTP) through the providers' verify APIs (Twilio Verify, Vonage
  Verify, Infobip 2FA, Sinch Verification) as an area of its own (`sendCode`, `checkCode`), not on
  `SmsBase`: the provider keeps the code, the channel may be voice or e-mail, the errors differ.
- [11][low] Count the parts with the national language shift tables of 3GPP TS 23.038 (Turkish
  first) in `smsSegmentTool`, as an option, so the Turkish drivers report what the operators bill.
- [12][low] Add signed requests to `@leyyo/sms-vonage` (`signatureSecret`, `signatureMethod`) for
  accounts that require them, after settling how the string to sign is built (the docs and
  Vonage's SDK differ).
- [13][low] Map Netgsm's templates (`POST /sms/v3/send/template`) in `@leyyo/sms-netgsm`.
- [14][low] Send Alibaba Cloud templates to the Chinese mainland from international-site accounts
  through `SendMessageWithTemplate` (Dysmsapi 2018-05-01).
- [15][low] Let `@leyyo/sms-mutlucell` send to numbers outside Turkey once Mutlucell documents
  their form.
- [16][low] Send Plivo's bulk `dst` (up to 1,000 numbers, `<`-joined) in one call once Plivo
  documents that the uuids follow the order of the numbers.
- [17][low] Add an `encoding` option to `@leyyo/sms-telnyx` (`auto`, `gsm7`, `ucs2`).

## Accounts (2026-11-21)

- [18][acc] Run the live tests on real accounts (`SMS_{DRIVER}_*` and `SMS_{DRIVER}_TEST_TO`, each
  README), and check what the fakes could only guess: which reason AWS answers for a bad number
  (`ValidationException` / `ConflictException`), ACS's codes besides 400 and 401, Plivo's error
  texts, Vonage's answer to wrong Basic credentials, the per-message statuses of ClickSend, the
  answers of Mutlucell and Verimor, and whether Huawei takes the base64 of the raw digest as
  `PasswordDigest` (`E000105` means it wants the hex form; then `huaweiWsseSigner` of
  leyyo/http-mono needs that form as an option; `docs/design.md` decision 15).

## Drivers (2026-11-22)

- [19][low] Move `@leyyo/sms-mobildev` to Mobildev's JSON API (`/v1/transactional/send`, an API
  key and an HMAC-SHA256 signature in `X-Signature`, a `signer` of `HttpClient`) once Mobildev
  settles its request and answer (its document shows both XML and JSON examples and placeholder
  answers).
- [20][low] Check Mobildev's `EDate` on a real account: the driver sends it as the end of the
  validity (`sendAt` or now, plus `validityMs`), inferred from its name and Mutlucell's `bitis`;
  Mobildev documents it nowhere.
- [21][low] Send Infobip's API key (`Authorization: App <key>`) in `@leyyo/sms-infobip` through a
  `signer` of `HttpClient`, beside Basic (`docs/design.md` decision 11).
- [22][low] Check BTK's board decision 398/2025 (alphanumeric sender ids of 3 to 11 characters, no
  leading, trailing or double spaces, no letters that imitate digits) from its PDF, and apply what
  it says to the Turkish drivers only (Netgsm, İleti Merkezi, Verimor, Mutlucell, Mobildev), not to
  the base. Found only in search excerpts on 2026-11-22; the PDF on btk.gov.tr did not open.
