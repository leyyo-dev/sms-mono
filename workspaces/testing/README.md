<!-- prettier-ignore-start -->
<!-- banner:start -->
```text
 ░███████ ░█████████████  ░███████
░██       ░██   ░██   ░██░██
 ░███████ ░██   ░██   ░██ ░███████
       ░██░██   ░██   ░██       ░██
 ░███████ ░██   ░██   ░██ ░███████

   ░██                        ░██   ░██
   ░██                        ░██
░████████░███████  ░███████░████████░██░████████  ░████████
   ░██  ░██    ░██░██         ░██   ░██░██    ░██░██    ░██
   ░██  ░█████████ ░███████   ░██   ░██░██    ░██░██    ░██
   ░██  ░██              ░██  ░██   ░██░██    ░██░██   ░███
    ░████░███████  ░███████    ░████░██░██    ░██ ░█████░██
                                                        ░██
                                                  ░███████
```
<!-- banner:end -->
<!-- prettier-ignore-end -->

🟩 leyyo
🟩 sms
🟩 testing
🟩 stable
🟩 node-only

🟦 typescript

🟥 x-be-component
🟥 x-mr-child

Stability: stable — follows semantic versioning from 1.0.

Runtime: Node.js only (test tooling).

# @leyyo/sms-testing

The shared tests of the sms packages, on Vitest: every package built on `@leyyo/sms` runs
them from its own test file against its own connection, so all of them keep the same behaviour.

```bash
npm install --save-dev vitest @leyyo/sms-testing
```

```ts
import { smsSuite } from '@leyyo/sms-testing';

smsSuite(3, async () => ({ sms /* , ... */ }));
```

It is a test package: a dev dependency of tests only, never a dependency of production code, so
an application installed with `npm ci --omit=dev` carries neither it nor Vitest. The fakes that
need no Vitest (memory drivers and helpers) stay in `@leyyo/sms/testing`.

## Exports

- `smsSuite`: the behaviour every SMS driver must have: a send with every field and a result per recipient, refusals before the driver, error mapping (`failNext`), a send after `close`.
- `smsVerifySuite`: the behaviour every verification driver (`SmsVerifyBase` of `@leyyo/sms/verify`) must have: a code sent and a pending verification answered, a wrong code as an answer and the right one approved, invalid requests refused before the driver, error mapping (`failNext`), a call after `close`.
- `smsTransportCheck`: inside a test, checks that a driver reports its address to the transport policy of `@leyyo/core` (common-1660): plain `http://` off loopback refused at attach in `production`, accepted with `insecure: { reason }` and listed, loopback and `https://` untouched.

Types:

- `SmsTransportCase`: a driver under the transport check, with how to attach one of its connections.
- `SmsSuiteFactory`: opens a connection for the suite.
- `SmsSuiteTarget`: a connected SMS connection, with what the suite may do with it.
- `SmsSuiteFailure`: a failure the suite asks a driver to fake, by the error class it must come out as.
- `SmsSuiteRefusal`: a field of the suite's full message that a driver refuses because its provider cannot take it.
