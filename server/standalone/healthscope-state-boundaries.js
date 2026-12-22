import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { gunzip } from 'node:zlib';
import { isLocalHealthScopeRequest } from './healthscope-local.js';

const ENDPOINT = '/api/healthscope/state-boundaries';
const LOOPBACK_BINDINGS = new Set(['localhost', '127.0.0.1', '::1']);
const WORKER = fileURLToPath(
  new URL(
    '../../tools/healthscope_staging/state_boundary_projection.py',
    import.meta.url,
  ),
);
const SOURCE_RECEIPT = fileURLToPath(
  new URL(
    '../../.gev-cache/healthscope/state-boundaries-source.json',
    import.meta.url,
  ),
);
const DETAIL = {
  world: { width: 360, height: 180, fallback: null },
  regional: { width: 40, height: 30, fallback: 'world' },
  local: { width: 8, height: 8, fallback: 'regional' },
};
const BOUNDS_NUMBER = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/;
const MAX_CACHE_BYTES = 32 * 1024 * 1024;
const CACHE_TTL_MS = 60_000;
const MAX_WORKERS = 2;
const execute = promisify(execFile);
const uncompress = promisify(gunzip);

class BoundaryRequestError extends Error {
  constructor(status, message, fallbackDetail = null) {
    super(message);
    this.status = status;
    this.fallbackDetail = fallbackDetail;
  }
}

export function parseStateBoundaryRequest(params) {
  if (
    [...params.keys()].some((key) => key !== 'detail' && key !== 'bounds') ||
    params.getAll('detail').length > 1 ||
    params.getAll('bounds').length > 1
  ) {
    throw new BoundaryRequestError(400, 'Invalid State boundary query');
  }
  const detail = params.get('detail') ?? 'world';
  if (!Object.hasOwn(DETAIL, detail)) {
    throw new BoundaryRequestError(400, 'Unknown State boundary detail');
  }
  const rawBounds =
    params.get('bounds') ?? (detail === 'world' ? '-180,-90,180,90' : '');
  const pieces = rawBounds.split(',');
  if (
    rawBounds.length > 150 ||
    pieces.length !== 4 ||
    !pieces.every((part) => BOUNDS_NUMBER.test(part))
  ) {
    throw new BoundaryRequestError(400, 'Invalid State boundary bounds');
  }
  const [west, south, east, north] = pieces.map(Number);
  const width = east >= west ? east - west : east - west + 360;
  if (
    ![west, south, east, north].every(Number.isFinite) ||
    Math.abs(west) > 180 ||
    Math.abs(east) > 180 ||
    south < -90 ||
    north > 90 ||
    south >= north ||
    width <= 0
  ) {
    throw new BoundaryRequestError(400, 'Invalid State boundary bounds');
  }
  if (width > DETAIL[detail].width || north - south > DETAIL[detail].height) {
    throw new BoundaryRequestError(
      413,
      'The viewport is too large for this State boundary detail',
      DETAIL[detail].fallback,
    );
  }
  return { detail, bounds: [west, south, east, north] };
}

async function queryWorker({ detail, bounds }, signal) {
  const validationVenv = join(
    tmpdir(),
    'healthscope-drc-boundary-validation',
    'venv',
    process.platform === 'win32' ? 'Scripts' : 'bin',
    process.platform === 'win32' ? 'python.exe' : 'python',
  );
  const python =
    process.env.HEALTHSCOPE_STATE_BOUNDARY_PYTHON ||
    (existsSync(validationVenv) ? validationVenv : 'python');
  try {
    const { stdout } = await execute(
      python,
      [
        '-I',
        WORKER,
        SOURCE_RECEIPT,
        'query',
        detail,
        `--bounds=${bounds.join(',')}`,
      ],
      {
        encoding: 'buffer',
        maxBuffer: 20 * 1024 * 1024,
        timeout: 25_000,
        windowsHide: true,
        signal,
      },
    );
    if (stdout[0] !== 0x1f || stdout[1] !== 0x8b)
      throw new Error('Missing geometry payload');
    return stdout;
  } catch (error) {
    if (
      error.code === 3 ||
      error.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER'
    ) {
      throw new BoundaryRequestError(
        413,
        'The viewport contains too much State boundary detail',
        DETAIL[detail].fallback,
      );
    }
    throw error;
  }
}

export function createStateBoundaryService({
  query = queryWorker,
  now = Date.now,
} = {}) {
  const pending = new Map();
  const cache = new Map();
  let cacheBytes = 0;

  function evict(key) {
    cacheBytes -= cache.get(key).result.byteLength;
    cache.delete(key);
  }

  return {
    async get(request, signal) {
      signal?.throwIfAborted();
      const key = `${request.detail}:${request.bounds.join(',')}`;
      const cached = cache.get(key);
      if (cached && cached.expiresAt > now()) {
        cache.delete(key);
        cache.set(key, cached);
        return cached.result;
      }
      if (cached) evict(key);

      let active = pending.get(key);
      if (!active) {
        if (pending.size >= MAX_WORKERS) {
          throw new BoundaryRequestError(
            503,
            'State boundary retrieval is busy. Try again.',
          );
        }
        const controller = new AbortController();
        active = { controller, consumers: 0 };
        const current = active;
        active.result = Promise.resolve()
          .then(() => query(request, controller.signal))
          .then((result) => {
            if (
              !controller.signal.aborted &&
              result.byteLength <= MAX_CACHE_BYTES
            ) {
              cache.set(key, { result, expiresAt: now() + CACHE_TTL_MS });
              cacheBytes += result.byteLength;
              while (cacheBytes > MAX_CACHE_BYTES || cache.size > 12) {
                evict(cache.keys().next().value);
              }
            }
            return result;
          })
          .finally(() => {
            if (pending.get(key) === current) pending.delete(key);
          });
        pending.set(key, active);
      }

      active.consumers += 1;
      let abort;
      try {
        return signal
          ? await Promise.race([
              active.result,
              new Promise((_, reject) => {
                abort = () => reject(signal.reason);
                signal.addEventListener('abort', abort, { once: true });
              }),
            ])
          : await active.result;
      } finally {
        if (abort) signal.removeEventListener('abort', abort);
        active.consumers -= 1;
        if (
          !active.consumers &&
          pending.get(key) === active &&
          signal?.aborted
        ) {
          pending.delete(key);
          active.controller.abort();
        }
      }
    },
  };
}

function reply(res, status, body, encoding) {
  if (res.destroyed || res.writableEnded) return;
  const headers = {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    Vary: 'Accept-Encoding',
  };
  if (encoding) headers['Content-Encoding'] = encoding;
  res.writeHead(status, headers);
  res.end(body);
}

function acceptsGzip(header) {
  return (
    typeof header === 'string' &&
    header.split(',').some((value) => {
      const [compression, quality = 'q=1'] = value.trim().split(/\s*;\s*/);
      return (
        compression.toLowerCase() === 'gzip' && Number(quality.slice(2)) > 0
      );
    })
  );
}

export function healthScopeStateBoundaryPlugin({
  enabled = false,
  service = createStateBoundaryService(),
} = {}) {
  return {
    name: 'healthscope-state-boundaries',
    apply: 'serve',
    config() {
      return {
        server: {
          fs: { deny: ['**/server/standalone/healthscope-state-boundaries*'] },
        },
      };
    },
    configureServer(server) {
      if (!enabled || !LOOPBACK_BINDINGS.has(server.config.server.host)) return;
      server.middlewares.use(async (req, res, next) => {
        let url;
        try {
          url = new URL(req.url, 'http://localhost');
        } catch {
          return next();
        }
        if (url.pathname !== ENDPOINT) return next();
        if (req.method !== 'GET' || !isLocalHealthScopeRequest(req)) {
          reply(
            res,
            403,
            JSON.stringify({
              error: 'State boundaries require the local pilot',
            }),
          );
          return;
        }

        const controller = new AbortController();
        const disconnect = () => controller.abort();
        res.once('close', disconnect);
        try {
          const query = parseStateBoundaryRequest(url.searchParams);
          const result = await service.get(query, controller.signal);
          if (acceptsGzip(req.headers['accept-encoding'])) {
            reply(res, 200, result, 'gzip');
          } else {
            reply(res, 200, await uncompress(result));
          }
        } catch (error) {
          if (controller.signal.aborted) return;
          const known = error instanceof BoundaryRequestError;
          const body = {
            error: known
              ? error.message
              : 'Verified State boundary data is unavailable',
            ...(known && error.fallbackDetail
              ? { fallbackDetail: error.fallbackDetail }
              : {}),
          };
          reply(res, known ? error.status : 503, JSON.stringify(body));
        } finally {
          res.off('close', disconnect);
        }
      });
    },
  };
}
