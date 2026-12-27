import { lookup } from 'node:dns/promises';
import http from 'node:http';
import https from 'node:https';
import { BlockList, isIP } from 'node:net';
import { gunzipSync, inflateSync, brotliDecompressSync } from 'node:zlib';

// Feed URLs are untrusted. Resolve once, reject nonpublic networks, and pin that
// address to the socket while retaining the original hostname for Host/TLS.
const blockedV4 = new BlockList();
for (const [address, prefix] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8],
  ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24],
  ['192.168.0.0', 16], ['192.88.99.0', 24], ['198.18.0.0', 15],
  ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4],
] as Array<[string, number]>) blockedV4.addSubnet(address, prefix, 'ipv4');
const globalV6 = new BlockList();
globalV6.addSubnet('2000::', 3, 'ipv6');
const blockedV6 = new BlockList();
for (const [address, prefix] of [['2001::', 23], ['2001:db8::', 32], ['2002::', 16], ['3fff::', 20]] as Array<[string, number]>) {
  blockedV6.addSubnet(address, prefix, 'ipv6');
}
export function isPublicAddress(address: string): boolean {
  const family = isIP(address);
  if (family === 4) return !blockedV4.check(address, 'ipv4');
  // This also rejects loopback, mapped IPv4, NAT64, ULA and link-local addresses.
  return family === 6 && globalV6.check(address, 'ipv6') && !blockedV6.check(address, 'ipv6');
}

export async function resolvePublicUrl(input: string): Promise<{ url: URL; address: string; family: 4 | 6 }> {
  if (/[\\\u0000-\u0020]/.test(input)) throw new Error('Invalid outbound URL');
  const url = new URL(input);
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) throw new Error('Only public HTTP(S) URLs without credentials are supported');
  if (url.port && !['80', '443'].includes(url.port)) throw new Error('Feed URLs must use port 80 or 443');
  const hostname = url.hostname.replace(/^\[|\]$/g, '').replace(/\.$/, '').toLowerCase();
  if (hostname === 'localhost' || hostname.endsWith('.localhost') || hostname.endsWith('.local') || hostname.endsWith('.internal')) throw new Error('Private destinations are not permitted');
  const literalFamily = isIP(hostname);
  const addresses = literalFamily ? [{ address: hostname, family: literalFamily }] : await lookup(hostname, { all: true, verbatim: true });
  if (!addresses.length || addresses.some(item => !isPublicAddress(item.address))) throw new Error('Private or reserved network destinations are not permitted');
  return { url, address: addresses[0].address, family: addresses[0].family as 4 | 6 };
}

interface SafeFetchOptions {
  method?: 'GET' | 'HEAD' | 'POST';
  headers?: Record<string, string>;
  body?: string;
  allowAuthorization?: boolean;
  /** For public unauthenticated fetches (e.g. RSS), upgrade HTTPS->HTTP redirects to HTTPS instead of failing. */
  upgradeHttpDowngrade?: boolean;
  timeoutMs?: number;
  maxBytes?: number;
  truncateAtMaxBytes?: boolean;
}
interface SafeResponse {
  status: number;
  statusText: string;
  ok: boolean;
  headers: Headers;
  text(): Promise<string>;
}

export async function safeFetch(input: string, options: SafeFetchOptions = {}): Promise<SafeResponse> {
  const timeoutMs = options.timeoutMs ?? 20_000;
  const maxBytes = options.maxBytes ?? 5 * 1024 * 1024;
  const deadline = Date.now() + timeoutMs;
  let target = input;
  for (let redirects = 0; redirects <= 5; redirects++) {
    const remaining = deadline - Date.now();
    if (remaining <= 0) throw new Error('Outbound request timed out');
    let dnsTimer: ReturnType<typeof setTimeout> | undefined;
    const resolved = await Promise.race([
      resolvePublicUrl(target),
      new Promise<never>((_resolve, reject) => { dnsTimer = setTimeout(() => reject(new Error('DNS resolution timed out')), remaining); }),
    ]).finally(() => clearTimeout(dnsTimer));
    const response = await new Promise<SafeResponse>((resolve, reject) => {
      const transport = resolved.url.protocol === 'https:' ? https : http;
      const headers: Record<string, string> = { ...options.headers, 'Accept-Encoding': 'identity' };
      // Do not accept caller-supplied credentials, host overrides, or cookies (unless explicitly opted in for OAuth APIs).
      const stripPattern = options.allowAuthorization
        ? /^(proxy-authorization|cookie|host)$/i
        : /^(authorization|proxy-authorization|cookie|host)$/i;
      for (const name of Object.keys(headers)) if (stripPattern.test(name)) delete headers[name as keyof typeof headers];
      if (options.body !== undefined) {
        headers['Content-Length'] = String(Buffer.byteLength(options.body, 'utf8'));
      }
      const req = transport.request(resolved.url, {
        method: options.method ?? 'GET', headers, agent: false,
        family: resolved.family,
        lookup: (_hostname, _options, callback) => callback(null, resolved.address, resolved.family),
      }, res => {
        const status = res.statusCode ?? 502;
        const responseHeaders = new Headers();
        for (const [name, value] of Object.entries(res.headers)) {
          if (value !== undefined) responseHeaders.set(name, Array.isArray(value) ? value.join(', ') : value);
        }
        const chunks: Buffer[] = [];
        let bytes = 0;
        let settled = false;
        const encodingHeader = responseHeaders.get('content-encoding')?.toLowerCase();
        const canTruncate = Boolean(
          options.truncateAtMaxBytes && (!encodingHeader || encodingHeader === 'identity')
        );
        const finishResolve = (body: Buffer) => {
          if (settled) return;
          settled = true;
          resolve({
            status,
            statusText: res.statusMessage ?? '',
            ok: status >= 200 && status < 300,
            headers: responseHeaders,
            text: async () => body.toString('utf8'),
          });
        };
        const finishReject = (err: unknown) => {
          if (settled) return;
          settled = true;
          reject(err);
        };
        res.on('data', (chunk: Buffer) => {
          if (settled) return;
          if (bytes + chunk.length > maxBytes) {
            if (canTruncate) {
              const remainingBytes = Math.max(0, maxBytes - bytes);
              if (remainingBytes > 0) chunks.push(chunk.subarray(0, remainingBytes));
              finishResolve(Buffer.concat(chunks));
              req.destroy();
              return;
            }
            req.destroy(new Error('Outbound response exceeds size limit'));
            return;
          }
          bytes += chunk.length;
          chunks.push(chunk);
        });
        res.on('error', finishReject);
        res.on('end', () => {
          if (settled) return;
          try {
            let body: Buffer = Buffer.concat(chunks);
            const encoding = body.length ? encodingHeader : undefined;
            const decompressOptions = { maxOutputLength: maxBytes };
            if (encoding === 'gzip') body = gunzipSync(body, decompressOptions);
            else if (encoding === 'deflate') body = inflateSync(body, decompressOptions);
            else if (encoding === 'br') body = brotliDecompressSync(body, decompressOptions);
            else if (encoding && encoding !== 'identity') throw new Error('Unsupported content encoding');
            if (body.length > maxBytes) throw new Error('Outbound response exceeds size limit');
            finishResolve(body);
          } catch (error) { finishReject(error); }
        });
      });
      const timer = setTimeout(() => req.destroy(new Error('Outbound request timed out')), Math.max(1, deadline - Date.now()));
      req.on('error', error => { reject(error); });
      req.on('close', () => clearTimeout(timer));
      if (options.body !== undefined) req.write(options.body);
      req.end();
    });
    if (![301, 302, 303, 307, 308].includes(response.status)) return response;
    const location = response.headers.get('location');
    if (!location) throw new Error('Redirect missing destination');
    if (redirects === 5) throw new Error('Too many redirects');
    const next = new URL(location, resolved.url);
    if (resolved.url.protocol === 'https:' && next.protocol !== 'https:') {
      if (options.upgradeHttpDowngrade && !options.allowAuthorization && next.protocol === 'http:') {
        next.protocol = 'https:';
        if (next.port === '80') next.port = '';
        if (next.toString() === resolved.url.toString()) {
          throw new Error('HTTPS downgrade redirect rejected');
        }
      } else {
        throw new Error('HTTPS downgrade redirect rejected');
      }
    }
    target = next.toString();
  }
  throw new Error('Too many redirects');
}
