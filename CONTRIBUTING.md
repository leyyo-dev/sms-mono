# Contributing

A Leyyo monorepo (the leyyo `mon` rules). Its packages live in `workspaces/<folder>` and share one
version; the root `workspaces` field lists them in build order. The developer tools (bump, commit,
publish, banner, generate) come from the global leyyo CLI (`npm i -g @leyyo/cli-runner`); nothing
a CI runs needs it.

## Dependencies

- `@leyyo/core` comes from the registry; it is a peer dependency of every package, and a dev
  dependency for its own tests.
- Inside this repository packages resolve to their source through the `@leyyo/sms-mono`
  condition (tsconfig `customConditions`, Vitest `resolve.conditions`), in builds to `dist/`.
  Every Leyyo monorepo has its own condition, so packages of another one resolve to their `dist/`.

## Code

English, JSDoc on every export, `.ts` extensions in relative imports, `import type`, full
strictness, no `any`, standard TC39 decorators, `@leyyo/core` imported first. FQNs come from each
package's `src/leyyo/namespace.ts` (`FQN.of('X')`, prefix `leyyo.sms`), made with `leyyo g fqn leyyo.sms -w base`;
the packages so far write their FQNs as text (`leyyo.sms.SmsInvalidError`).

- SMS senders are data sources (the leyyo `dsr` rule, `prv.6.1`): a driver `Sms{Driver}` extends
  `SmsBase`, its setup `SmsSetup` (`.configure(...)`, `.native(...)`, `.optional()`, `.hook(...)`,
  `.attach()`); its config `Sms{Driver}Config` (`SMS_{DRIVER}_*`, with `FROM` for the default
  sender) is on demand, its credentials and addresses sealed, its secrets `@Secret()`. A driver
  reads its options when it opens, never in its constructor.
- A connection is `outbound` (`static direction` of `SmsBase`, `dsr.3.8`): the host reads and checks
  its config at start but opens it on its first send, unless it is eager (`eager`,
  `SMS_{DRIVER}_EAGER`, `SMS_EAGER`; the area key wins). A driver with a heavy library (the AWS SDK)
  loads it in `open` with `await import(...)` (types with `import type`) and re-exports it only
  from a `/sdk` entry, never from its main one.
- The base checks and normalizes every message (`WireSms`) before a driver sees it; a driver never
  checks a message again. It implements `open`, `disconnect`, `deliver(native, wire, signal)`
  (answering `SmsDelivery`: a result per recipient, the batch id), `errorClassOf` and, when the
  provider has a free call, `pingServer`; it passes the `signal` of `callTimeoutMs` on. A provider
  that takes one number per call goes through `deliverEach`.
- HTTP providers are called through `HttpClient` of `@leyyo/http` (no correlation id, no baggage,
  `retry: false` on every call), never through the provider's SDK. A provider that signs every
  request in `Authorization`, which `HttpClient` writes only as `Bearer` or `Basic`, uses the
  vendor's HTTP layer instead (`docs/design.md` decision 10): AWS its SDK, Tencent Cloud its SDK,
  ACS the pipeline of the Azure SDK; always one attempt, the `AbortSignal` passed on, tested
  through the SDK's endpoint against a fake on a local HTTP server.
- A driver maps the provider's own codes first, then the status (`classOfStatus`), also for an
  error inside a `200`. What its provider cannot take it refuses with `SmsInvalidError` before the
  call (`from`, `to`, `text`, `template`, `send-at`, `validity`); a `reference` or tags it cannot
  carry it drops, and its README says so. It never sends a message again on its own.
- Numbers reach a driver in E.164; it converts them to its provider's form. Never a real phone
  number or e-mail address in code, tests or docs: the fictional ranges (`+1 202 555 01xx`,
  `+44 7700 900xxx`) and `.example` domains only.
- Error classes: one per kind (`err`), each in its own file, with its `en` text in
  `src/assets/i18n/en.json`; the literals (`SmsEncoding`, `SmsSenderKind`) are registered in
  `src/literals.ts` with their texts; a test checks them.
- Every package registers itself with `packageGuard` in `src/leyyo/guard.ts`, the first import of its
  `index.ts`.

## Tests

- Vitest; tests live in each package's `test/` folder as `*.test.ts`, named by their id
  (`[sms-t12] ...`, numbers from `commands/next-id.cjs` of leyyo/common-mono).
- `describe`/`test` are imported from `vitest` (never `it`); assertions use `node:assert`
  (`import { strict as assert } from 'node:assert'`), and `testMatch` of `@leyyo/core/testing`
  where it has no form. Never Vitest's `expect`.
- Test runs are quiet: test workers write nothing to stdout (`vitest.setup.ts`).
- `npm run test:dist` runs the tests on the built packages (after `npm run build`);
  `LEYYO_TEST_MODE` is `dist` then, `source` otherwise (`vitest.shared.ts`). What a package exports
  is imported by its name, never from `../src/...`. A test of an internal module (`wire-builder.ts`
  of the base) is a test of the sources only: it is skipped under `dist` (`test.skipIf(IS_DIST)` /
  `describe.skipIf(IS_DIST)`) and loads the module with `await import(...)` in a `beforeAll` or in
  the test, never with a static import, which would register the package's classes a second time
  beside the built copy (`FQN "…" is already used`) (2026-12-23). The fake of Sinch's Verification
  API (`workspaces/sinch/test/fake-verify-api.ts`) checks signatures with the source module in both
  modes: it reaches no registry.
- The base ships `SmsMemory` (`prv.6.8`, `prv.6.11`) under its `/testing` export; `smsSuite` is in
  `@leyyo/sms-testing`, a dev dependency next to Vitest;
  the contract of the area runs through `SmsMemory` (`dataSourceContractSuite` of `@leyyo/test`).
  `SmsMemory` sets `static defaultEager = true` (`false` on `SmsBase`), so it opens at start when
  neither `eager` nor `SMS_EAGER` says otherwise; a driver that opens something real keeps
  `false`.
  Every driver runs `smsSuite` against a fake of its provider on a local HTTP server
  (`vitestKit.useHttpServer` of `@leyyo/test`, `test/fake-api.ts`), giving the fields it refuses
  in `refuses` and a `template` when it refuses `text`. No test reaches the network.
- The live test of a driver is `test/live.test.ts`, run when its keys (`SMS_{DRIVER}_*`, `dsr.7.1`)
  and `SMS_{DRIVER}_TEST_TO` are set, skipped otherwise; it prints no value.
- A live suite names what it runs against with `vitestKit.useRealRun(...)` of `@leyyo/test`. A
  full run with the driver's keys and `LEYYO_REAL_RUNS=1` (`LEYYO_REAL_RUNS=1 npm test`) records
  it in `docs/real-runs.json`; never record with a filter (`-t`, one file), and never write a
  line by hand.

## Before committing

`npm run check` must pass. Packages version on their own: every commit raises the version of
each package it changes and leaves the others as they are. Stage the files (`git add`), then
`leyyo commit "<message>"` raises the build number of the changed packages when needed
(`leyyo bump minor -w <workspace>` and the like for a bigger step). The pre-commit hook
(`leyyo guard`) refuses a commit that leaves a changed package at its version in `HEAD` or moves
the version of a package that did not change.
