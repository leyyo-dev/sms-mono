<!-- prettier-ignore-start -->
<!-- banner:start -->
```text
                                   ░██         ░██      ░██
                                   ░██         ░██      ░██
 ░███████ ░█████████████  ░███████ ░████████░████████░████████░████████
░██       ░██   ░██   ░██░██░██████░██    ░██  ░██      ░██   ░██    ░██
 ░███████ ░██   ░██   ░██ ░███████ ░██    ░██  ░██      ░██   ░██    ░██
       ░██░██   ░██   ░██       ░██░██    ░██  ░██      ░██   ░███   ░██
 ░███████ ░██   ░██   ░██ ░███████ ░██    ░██   ░████    ░████░██░█████
                                                              ░██
                                                              ░██
```
<!-- banner:end -->
<!-- prettier-ignore-end -->

🟩 leyyo
🟩 sms
🟩 delivery-report
🟩 webhook
🟩 http
🟩 stable

🟦 typescript

🟥 x-be-component
🟥 x-mr-child

Stability: stable — follows semantic versioning from 1.0.

# @leyyo/sms-http

`@SmsReports`: a route of `@leyyo/server` that takes the delivery reports of an SMS connection,
verified by its driver (`report` of `@leyyo/sms`).

```bash
npm install @leyyo/sms-http @leyyo/sms @leyyo/server @leyyo/core
```

```ts
import { Input, Output, type HandlerContext } from '@leyyo/core';
import { HttpApi, Post, Status } from '@leyyo/common-http';
import { SMS_REPORTS, SmsReports } from '@leyyo/sms-http';

@HttpApi('/sms')
class SmsReportApi {
  @Post('/twilio/status')
  @SmsReports('twilio')
  // the connection by its name in smses; `main` without one
  @Input('unknown')
  @Output('undefined')
  @Status(204)
  twilio(_input: unknown, ctx?: HandlerContext): Promise<void> {
    for (const report of ctx?.get(SMS_REPORTS) ?? []) {
      // report.messageId, report.status ('delivered', 'failed', ...), report.reason
    }
    return Promise.resolve();
  }
}
```

- It hands the address of the call, its headers and its raw body (`HttpRequest.rawBody` of
  `@leyyo/server`) to `report` of the connection before the other checks and the input pipeline:
  a forged report never reaches the handler (`SmsReportSignatureError`, 401; sms-t285).
- The address is built from the request (`X-Forwarded-Proto`, `X-Forwarded-Host` or `Host`, the
  path and the query). Behind a gateway that rewrites it, set the callback address in the options
  of the driver (`statusCallback` of Twilio, `statusUrl` of Plivo): the signature is checked over
  that one.
- It is the route's security (tags `security` and `secures-itself`): the route needs no other. On an
  application that secures every route, put `@Public()` of `@leyyo/security` next to it.
- The decorator's FQN is `leyyo.sms.http.SmsReports`.
