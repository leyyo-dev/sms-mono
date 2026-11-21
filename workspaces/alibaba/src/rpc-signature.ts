import { createHmac } from 'node:crypto';

/**
 * The signature of Alibaba Cloud's RPC APIs (signature version 1.0, HMAC-SHA1): the parameters
 * sorted by name, each name and value percent-encoded (RFC 3986), joined, encoded again into
 * `{METHOD}&%2F&{query}`, signed with `{secret}&`. It goes in the `Signature` parameter, not in an
 * `Authorization` header, so a request carries it in its form body.
 * @see https://www.alibabacloud.com/help/en/sdk/product-overview/rpc-mechanism
 */
class RpcSignature {
  /** The `Signature` of the parameters (without `Signature`) for `method`. */
  sign(method: string, params: Readonly<Record<string, string>>, secret: string): string {
    const query = Object.keys(params)
      .sort()
      .map((name) => `${this.encode(name)}=${this.encode(params[name] ?? '')}`)
      .join('&');
    const toSign = `${method.toUpperCase()}&${this.encode('/')}&${this.encode(query)}`;
    return createHmac('sha1', `${secret}&`).update(toSign, 'utf8').digest('base64');
  }

  /** The form body of the parameters: `name=value&...`, percent-encoded as the signature. */
  form(params: Readonly<Record<string, string>>): string {
    return Object.entries(params)
      .map(([name, value]) => `${this.encode(name)}=${this.encode(value)}`)
      .join('&');
  }

  /**
   * Percent-encoding of RFC 3986: everything but `A-Z a-z 0-9 - _ . ~`, UTF-8; a space is `%20`,
   * never `+`.
   */
  encode(value: string): string {
    return encodeURIComponent(value).replace(
      /[!'()*]/g,
      (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`,
    );
  }
}

/** The signature of Alibaba Cloud's RPC APIs. */
export const rpcSignature = new RpcSignature();
