import { randomBytes, timingSafeEqual } from 'node:crypto';
import { openLocalWorkflowStore } from './healthscope-local-store.js';

const ENDPOINT = '/api/healthscope/local-workflow';
const COOKIE = 'healthscope_local_test';
const SESSION_SECONDS = 8 * 60 * 60;
const MAX_SESSIONS = 128;
const MAX_BODY_BYTES = 16 * 1024;
const TOKEN_FORMAT = /^[A-Za-z0-9_-]{43}$/;
const NOTE_ID_FORMAT = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const DECISIONS = new Set(['Pending review', 'Monitor', 'Escalate', 'Dismiss']);
const ALL_SOURCES = ['WAHIS', 'GDACS'];

const ACCOUNTS = new Map(
  [
    {
      id: 'analyst-a',
      label: 'Local test analyst A',
      role: 'analyst',
      sources: ALL_SOURCES,
    },
    {
      id: 'analyst-b',
      label: 'Local test analyst B',
      role: 'analyst',
      sources: ALL_SOURCES,
    },
    {
      id: 'leadership',
      label: 'Local test leadership',
      role: 'leadership',
      sources: ['WAHIS'],
    },
    {
      id: 'restricted-analyst',
      label: 'Local test analyst (WAHIS only)',
      role: 'analyst',
      sources: ['WAHIS'],
    },
  ].map((account) => [account.id, account]),
);

const accountView = ({ id, label, role }) => ({ id, label, role });
const accountOptions = [...ACCOUNTS.values()].map(accountView);

class WorkflowError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function respond(res, status, data, headers) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    ...headers,
  });
  res.end(JSON.stringify(data));
}

function makeToken() {
  return randomBytes(32).toString('base64url');
}

function sessionCookie(req, token, seconds) {
  const secure = req.socket.encrypted ? '; Secure' : '';
  return `${COOKIE}=${token}; Path=${ENDPOINT}; Max-Age=${seconds}; HttpOnly; SameSite=Strict${secure}`;
}

function requireToken(req, session) {
  const supplied = req.headers['x-healthscope-csrf'];
  if (
    typeof supplied !== 'string' ||
    !TOKEN_FORMAT.test(supplied) ||
    !timingSafeEqual(Buffer.from(supplied), Buffer.from(session.csrfToken))
  )
    throw new WorkflowError(
      403,
      'This request is not bound to the current local test session.',
    );
}

function sessionView(session) {
  return {
    mode: 'local-test',
    cdcSignInConnected: false,
    accounts: accountOptions,
    session: session
      ? {
          account: accountView(ACCOUNTS.get(session.accountId)),
          csrfToken: session.csrfToken,
        }
      : null,
  };
}

async function readBody(req, fields) {
  if (
    !/^application\/json(?:\s*;|\s*$)/i.test(req.headers['content-type'] ?? '')
  )
    throw new WorkflowError(415, 'Use a JSON request body.');
  if (Number(req.headers['content-length']) > MAX_BODY_BYTES) {
    req.resume();
    throw new WorkflowError(413, 'The local test request is too large.');
  }
  const chunks = [];
  let bytes = 0;
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    bytes += chunk.length;
    if (bytes > MAX_BODY_BYTES) {
      req.resume();
      throw new WorkflowError(413, 'The local test request is too large.');
    }
    chunks.push(chunk);
  }
  let body;
  try {
    body = JSON.parse(
      new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks)),
    );
  } catch {
    throw new WorkflowError(400, 'Use a valid JSON object.');
  }
  if (
    !body ||
    typeof body !== 'object' ||
    Array.isArray(body) ||
    Object.keys(body).length !== fields.length ||
    !fields.every((field) => Object.hasOwn(body, field))
  )
    throw new WorkflowError(400, 'Unexpected or missing request fields.');
  return body;
}

function validatedText(value, name, limit) {
  const trimmed = typeof value === 'string' ? value.trim() : '';
  if (
    !trimmed ||
    trimmed.length > limit ||
    !trimmed.isWellFormed() ||
    /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(trimmed)
  )
    throw new WorkflowError(
      400,
      `${name} must have between 1 and ${limit} characters of test text.`,
    );
  return trimmed;
}

function validatedRevision(revision, min) {
  if (!Number.isSafeInteger(revision) || revision < min)
    throw new WorkflowError(400, 'A valid revision is required.');
  return revision;
}

function canReadEvent(account, event, decision) {
  if (!event || !account.sources.includes(event.source)) return false;
  if (account.role === 'analyst') return true;
  return (
    event.source === 'WAHIS' &&
    Boolean(event.relevance) &&
    decision?.status !== 'Dismiss' &&
    (event.status === 'On-going' ||
      (event.status === 'Stable' && decision?.status === 'Escalate'))
  );
}

function snapshotFor(projection, account, store) {
  const decisions = store.decisions();
  const records = projection.records.filter((event) =>
    canReadEvent(account, event, decisions.get(event.key)),
  );
  const visibleKeys = new Set(records.map(({ key }) => key));
  return {
    ...projection,
    sources: Object.fromEntries(
      Object.entries(projection.sources).filter(([source]) =>
        account.sources.includes(source),
      ),
    ),
    records: records.map((event) => {
      const related = event.relevance?.relatedEventKeys;
      if (!related?.some((key) => !visibleKeys.has(key))) return event;
      return {
        ...event,
        relevance: {
          ...event.relevance,
          relatedEventKeys: related.filter((key) => visibleKeys.has(key)),
          relationshipBasis: null,
        },
      };
    }),
    workflow: Object.fromEntries(
      records
        .filter(({ key }) => decisions.has(key))
        .map(({ key }) => [key, { decision: decisions.get(key) }]),
    ),
  };
}

function noEvent() {
  return new WorkflowError(
    404,
    'This event is unavailable to the current local test account.',
  );
}

export function createLocalWorkflow({
  isLocalRequest,
  loadProjection,
  databasePath,
}) {
  const sessions = new Map();
  let store;

  function sessionFromRequest(req) {
    const cookie = req.headers.cookie
      ?.split(/;\s*/)
      .find((part) => part.startsWith(`${COOKIE}=`));
    const token = cookie?.slice(COOKIE.length + 1);
    const session = sessions.get(token);
    if (!session) return null;
    if (session.expiresAt <= Date.now() || !ACCOUNTS.has(session.accountId)) {
      sessions.delete(token);
      return null;
    }
    return session;
  }

  function requireSession(req) {
    const session = sessionFromRequest(req);
    if (!session)
      throw new WorkflowError(401, 'Choose a local test account to continue.');
    requireToken(req, session);
    return session;
  }

  function startSession(accountId) {
    const now = Date.now();
    for (const [token, session] of sessions) {
      if (session.expiresAt <= now) sessions.delete(token);
    }
    if (sessions.size >= MAX_SESSIONS)
      sessions.delete(sessions.keys().next().value);
    const session = {
      accountId,
      token: makeToken(),
      csrfToken: makeToken(),
      expiresAt: now + SESSION_SECONDS * 1000,
    };
    sessions.set(session.token, session);
    return session;
  }

  async function handleSession(req, res) {
    if (req.method === 'GET') {
      respond(res, 200, sessionView(sessionFromRequest(req)));
      return;
    }
    if (req.method === 'POST') {
      const { accountId } = await readBody(req, ['accountId']);
      const previous = sessionFromRequest(req);
      if (previous) requireToken(req, previous);
      if (!ACCOUNTS.has(accountId))
        throw new WorkflowError(400, 'Unknown local test account.');
      if (previous) sessions.delete(previous.token);
      const session = startSession(accountId);
      respond(res, 200, sessionView(session), {
        'Set-Cookie': sessionCookie(req, session.token, SESSION_SECONDS),
      });
      return;
    }
    if (req.method === 'DELETE') {
      const session = requireSession(req);
      sessions.delete(session.token);
      respond(res, 200, sessionView(null), {
        'Set-Cookie': sessionCookie(req, '', 0),
      });
      return;
    }
    throw new WorkflowError(
      405,
      'Method is unavailable for local test sessions.',
    );
  }

  async function readAction(req, path, eventKey, noteId) {
    if (path === 'decision' && req.method === 'PUT' && !noteId) {
      const { status, rationale, revision } = await readBody(req, [
        'status',
        'rationale',
        'revision',
      ]);
      if (!DECISIONS.has(status))
        throw new WorkflowError(400, 'Choose a supported screening decision.');
      return {
        eventKey,
        kind: 'decision',
        itemId: '',
        revision: validatedRevision(revision, 0),
        status,
        body: validatedText(rationale, 'Rationale', 1000),
      };
    }
    if (path === 'notes' && req.method === 'POST' && !noteId) {
      const { text } = await readBody(req, ['text']);
      return {
        eventKey,
        kind: 'note',
        itemId: null,
        revision: 0,
        body: validatedText(text, 'Note', 2000),
      };
    }
    if (
      path === 'notes' &&
      req.method === 'PUT' &&
      NOTE_ID_FORMAT.test(noteId)
    ) {
      const { text, revision } = await readBody(req, ['text', 'revision']);
      return {
        eventKey,
        kind: 'note',
        itemId: noteId,
        revision: validatedRevision(revision, 1),
        body: validatedText(text, 'Note', 2000),
      };
    }
    throw new WorkflowError(404, 'Unknown local test workflow action.');
  }

  async function handle(req, res, next) {
    if (req.url !== ENDPOINT && !req.url?.startsWith(`${ENDPOINT}/`))
      return next();
    if (
      !isLocalRequest(req) ||
      Object.keys(req.headers).some(
        (name) => name === 'forwarded' || name.startsWith('x-forwarded-'),
      )
    )
      return respond(res, 404, { error: 'Unknown API route' });
    try {
      const route = req.url.slice(ENDPOINT.length);
      if (route === '/session') return await handleSession(req, res);

      const session = requireSession(req);
      const projection = await loadProjection();
      if (requireSession(req) !== session)
        throw new WorkflowError(401, 'The local test session changed.');
      const account = ACCOUNTS.get(session.accountId);
      store ??= openLocalWorkflowStore(databasePath, ACCOUNTS);
      if (route === '/snapshot' && req.method === 'GET') {
        respond(res, 200, snapshotFor(projection, account, store));
        return;
      }

      const match =
        /^\/events\/([^/?#]+)(?:\/(decision|notes)(?:\/([^/?#]+))?)?$/.exec(
          route,
        );
      if (!match)
        throw new WorkflowError(404, 'Unknown local test workflow route.');
      let key;
      try {
        key = decodeURIComponent(match[1]);
      } catch {
        throw noEvent();
      }
      const event = projection.records.find(
        (candidate) => candidate.key === key,
      );
      if (!canReadEvent(account, event, store.decision(key))) throw noEvent();
      if (req.method === 'GET' && !match[2]) {
        respond(res, 200, store.readEvent(key));
        return;
      }
      if (account.role !== 'analyst')
        throw new WorkflowError(
          403,
          'The local test leadership role is read-only.',
        );
      const action = await readAction(req, match[2], key, match[3]);
      if (requireSession(req) !== session)
        throw new WorkflowError(401, 'The local test session changed.');
      const status = store.write({ ...action, author: account.id });
      if (status === 404)
        throw new WorkflowError(404, 'No matching note exists on this event.');
      if (status === 403)
        throw new WorkflowError(
          403,
          'Only the note author may edit this note.',
        );
      if (status === 409)
        throw new WorkflowError(
          409,
          'A newer revision exists. Load it before editing.',
        );
      respond(res, 200, store.readEvent(key));
    } catch (error) {
      const status = error instanceof WorkflowError ? error.status : 503;
      const message =
        error instanceof WorkflowError
          ? error.message
          : 'Verified local test workflow data is unavailable.';
      respond(res, status, { error: message });
    }
  }

  function close() {
    sessions.clear();
    store?.close();
    store = undefined;
  }

  return { handle, close };
}
