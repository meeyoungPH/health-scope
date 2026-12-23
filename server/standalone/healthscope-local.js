import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import approval from '../../tools/healthscope_staging/wahis-2026-approval.json' with { type: 'json' };

const PROJECTION = new URL(
  '../../.gev-cache/healthscope/wahis-2026-pilot.json',
  import.meta.url,
);
// Written by the automatic WAHIS import after a new file passes its checks.
const AUTOMATIC_APPROVAL = new URL(
  '../../.gev-cache/healthscope/wahis-approval.json',
  import.meta.url,
);
const ENDPOINT = '/api/healthscope/local-pilot';
export const LOOPBACK_BINDINGS = new Set(['localhost', '127.0.0.1', '::1']);
const LOOPBACK_ADDRESS = /^(?:127\.0\.0\.1|::1|::ffff:127\.0\.0\.1)$/i;
const LOOPBACK_HOST = /^(?:localhost|127\.0\.0\.1|\[::1\])(?::[0-9]+)?$/i;

export function isLocalHealthScopeRequest(req) {
  const { host, origin, 'sec-fetch-site': site } = req.headers;
  return (
    LOOPBACK_HOST.test(host) &&
    LOOPBACK_ADDRESS.test(req.socket.remoteAddress) &&
    LOOPBACK_ADDRESS.test(req.socket.localAddress) &&
    (!origin ||
      origin === `${req.socket.encrypted ? 'https' : 'http'}://${host}`) &&
    (!site || site === 'same-origin') &&
    req.headers['x-healthscope-local-pilot'] === '1'
  );
}

function jsonResponse(res, status, body) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  res.end(body);
}

/**
 * Reads the projection when its hash matches the reviewed approval or the
 * automatic import's. An import replaces its files one at a time, so a reader
 * that lands between two of them gets the last verified bytes.
 */
export function createProjectionReader({
  projection = PROJECTION,
  automaticApproval = AUTOMATIC_APPROVAL,
  reviewedDigest = approval.projection_sha256,
} = {}) {
  let verified = null;
  return async () => {
    try {
      const bytes = await readFile(projection);
      const digest = createHash('sha256').update(bytes).digest('hex');
      if (digest !== reviewedDigest) {
        const automatic = JSON.parse(await readFile(automaticApproval, 'utf8'));
        if (digest !== automatic.projection_sha256)
          throw new Error('Local pilot data differs from its approval');
      }
      verified = bytes;
    } catch (error) {
      if (!verified) throw error;
    }
    return verified;
  };
}

export function healthScopeLocalPilotPlugin({
  enabled = false,
  readProjection = createProjectionReader(),
} = {}) {
  return {
    name: 'healthscope-local-pilot',
    apply: 'serve',
    config() {
      return {
        server: {
          fs: {
            deny: [
              '**/tools/healthscope_staging/**',
              '**/docs/wayfinder/health-scope-cdc-v1/**',
              '**/server/standalone/healthscope-local*',
            ],
          },
        },
      };
    },
    configureServer(server) {
      if (!enabled || !LOOPBACK_BINDINGS.has(server.config.server.host)) return;
      server.middlewares.use(async (req, res, next) => {
        if (
          req.url !== ENDPOINT ||
          req.method !== 'GET' ||
          !isLocalHealthScopeRequest(req)
        )
          return next();
        try {
          jsonResponse(res, 200, await readProjection());
        } catch {
          jsonResponse(
            res,
            503,
            JSON.stringify({
              error: 'Verified local pilot data is unavailable',
            }),
          );
        }
      });
    },
  };
}
