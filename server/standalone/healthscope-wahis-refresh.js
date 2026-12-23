/** Loads new WAHIS export files on a timer, by running the operator's local import script. */
import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  isLocalHealthScopeRequest,
  LOOPBACK_BINDINGS,
} from './healthscope-local.js';

const ENDPOINT = '/api/healthscope/wahis-status';
export const WAHIS_CHECK_MS = 60 * 60_000;
const RUN_LIMIT = 15 * 60_000;
const ROOT = fileURLToPath(new URL('../../', import.meta.url));
// The script and the exports it reads stay on the operator's computer.
const SCRIPT = fileURLToPath(
  new URL(
    '../../tools/healthscope_staging/auto_refresh_wahis.py',
    import.meta.url,
  ),
);
const STATES = new Set(['current', 'updated', 'held', 'unavailable']);

const text = (value, max) =>
  typeof value === 'string' && value.trim() ? value.trim().slice(0, max) : null;

/** The script's last output line as a status, or an error when it is not one. */
export function wahisStatus(stdout) {
  const result = JSON.parse(stdout.trim().split('\n').at(-1));
  if (!STATES.has(result?.state)) throw new Error('Unexpected import result');
  return {
    state: result.state,
    exportDate: /^\d{4}-\d{2}-\d{2}$/.test(result.exportDate)
      ? result.exportDate
      : null,
    heldFile: text(result.heldFile, 120),
    reason: text(result.reason, 300),
    unknownDiseases: (Array.isArray(result.unknownDiseases)
      ? result.unknownDiseases
      : []
    )
      .map((label) => text(label, 220))
      .filter(Boolean)
      .slice(0, 50),
  };
}

function runScript() {
  const python =
    process.env.HEALTHSCOPE_PYTHON ||
    (process.platform === 'win32' ? 'py' : 'python3');
  return new Promise((resolve, reject) => {
    execFile(
      python,
      ['-B', SCRIPT],
      {
        cwd: ROOT,
        env: { ...process.env, PYTHONIOENCODING: 'utf-8' },
        maxBuffer: 1_000_000,
        timeout: RUN_LIMIT,
        windowsHide: true,
      },
      (error, stdout, stderr) => {
        if (!error) return resolve(stdout);
        reject(new Error(stderr.trim().split('\n').at(-1) || error.message));
      },
    );
  });
}

export function createWahisRefresh({ run = runScript, now = Date.now } = {}) {
  let status = { state: 'checking', checkedAt: null };
  let pending = null;
  return {
    status: () => status,
    /** Look for a new export. Calls made during a check share it. */
    check() {
      pending ??= Promise.resolve()
        .then(run)
        .then(wahisStatus)
        .catch((error) => {
          console.warn(`[healthscope] WAHIS check failed: ${error.message}`);
          return {
            ...status,
            state: 'unavailable',
            reason: 'The import script could not run',
          };
        })
        .then((result) => {
          status = { ...result, checkedAt: new Date(now()).toISOString() };
          return status;
        })
        .finally(() => {
          pending = null;
        });
      return pending;
    },
  };
}

export function healthScopeWahisRefreshPlugin({
  enabled = false,
  installed = existsSync(SCRIPT),
  service = createWahisRefresh(),
} = {}) {
  return {
    name: 'healthscope-wahis-refresh',
    apply: 'serve',
    configureServer(server) {
      if (
        !enabled ||
        !installed ||
        !LOOPBACK_BINDINGS.has(server.config.server.host)
      )
        return;
      service.check();
      const timer = setInterval(() => service.check(), WAHIS_CHECK_MS);
      timer.unref();
      server.httpServer?.once('close', () => clearInterval(timer));
      server.middlewares.use((req, res, next) => {
        if (
          req.url !== ENDPOINT ||
          req.method !== 'GET' ||
          !isLocalHealthScopeRequest(req)
        )
          return next();
        res.writeHead(200, {
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'no-store',
          'X-Content-Type-Options': 'nosniff',
        });
        res.end(JSON.stringify(service.status()));
      });
    },
  };
}
