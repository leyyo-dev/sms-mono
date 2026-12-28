import { defineInterceptor, token, type HandlerContext } from '@leyyo/core';
import { SmsReportSignatureError, smses, type SmsReport } from '@leyyo/sms';
import { HTTP_REQUEST, type HttpRequest } from '@leyyo/server';
import { FQN } from './leyyo/namespace.ts';

/** The reports of the delivery report a route of `@SmsReports` took: `ctx.get(SMS_REPORTS)`. */
export const SMS_REPORTS = token<readonly SmsReport[]>(FQN.of('SmsReports'));

/** The options of `@SmsReports`: the connection by its name in `smses`, `main` by default. */
type ReportConnection = string | undefined;

/**
 * The address the provider called, as the request shows it: the scheme of `X-Forwarded-Proto`,
 * the host, the path and the query. A driver whose options give its callback address uses that
 * one for the signature instead.
 */
const urlOf = (request: HttpRequest): string => {
  const proto = request.headers['x-forwarded-proto']?.split(',')[0]?.trim() ?? 'http';
  const host = request.headers['x-forwarded-host'] ?? request.headers['host'] ?? 'localhost';
  const query = new URLSearchParams();
  for (const [name, value] of Object.entries(request.query)) {
    for (const v of typeof value === 'string' ? [value] : value) {
      query.append(name, v);
    }
  }
  const text = query.toString();
  return `${proto}://${host}${request.path}${text === '' ? '' : `?${text}`}`;
};

const def = defineInterceptor<ReportConnection>({
  fqn: FQN.of('SmsReports'),
  contexts: ['http'],
  // The provider's signature (or the secret of the address) is the call's credential: the route
  // needs no other security, and no security layer either.
  // Only on a route: the whole application never takes one sender's signature (common-1752).
  tags: ['security', 'secures-itself', 'route-only'],
  // Around the checks and the input pipeline: nothing reads a call before it is verified.
  wraps: 'call',
  callback: async (
    ctx: HandlerContext,
    connection: ReportConnection,
    call: () => Promise<unknown>,
  ): Promise<unknown> => {
    const request = ctx.find(HTTP_REQUEST);
    const sms = smses.get(connection);
    if (request === undefined) {
      throw new SmsReportSignatureError({
        connection: sms.name,
        driver: sms.tech,
        reason: 'not over HTTP',
      });
    }
    const reports = await sms.report({
      url: urlOf(request),
      headers: request.headers,
      body: request.rawBody ?? '',
    });
    ctx.set(SMS_REPORTS, reports);
    return call();
  },
});

/**
 * Takes a route only for the verified delivery reports of an SMS connection:
 * `@SmsReports('twilio')` (`main` without a name). It hands the address, the headers and the raw
 * body of the call (`HttpRequest.rawBody` of `@leyyo/server`) to `report` of the connection before
 * the other checks and the input pipeline, so a forged report never reaches the handler
 * (`SmsReportSignatureError`, 401); the handler reads them with `ctx.get(SMS_REPORTS)`. It is the
 * route's security (tags `security` and `secures-itself`); on an application that secures every
 * route, put `@Public()` of `@leyyo/security` (2.0.49 or later) next to it, which drops that
 * `@Authenticate` and never this check. Put on a controller, it stays under a method's
 * `@Public()` too (`@leyyo/core` 2.0.277 or later).
 */
export const SmsReports = def.factory((connection?: string) => def.decorate(connection));
