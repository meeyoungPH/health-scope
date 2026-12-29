/** Public CDC notices only. Fetch targets are derived from a fixed-origin index. */
import { parse } from '@vue/compiler-dom';
import {
  mkdir,
  readFile,
  rename,
  stat,
  unlink,
  writeFile,
} from 'node:fs/promises';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { isLocalHealthScopeRequest } from './healthscope-local.js';

export const CDC_NOTICES_URL = 'https://wwwnc.cdc.gov/travel/notices';
const TTL = 60 * 60_000;
/** A saved copy older than this is out of date, so a failed refresh shows none. */
const MAX_STALE = 7 * 24 * 60 * 60_000;
const LIMIT = 150;
const CACHE_LIMIT = 5_000_000;
const CACHE_PATH = fileURLToPath(
  new URL(
    '../../.gev-cache/healthscope/cdc-travel-notices.json',
    import.meta.url,
  ),
);
const pathPattern = /^\/travel\/notices\/level([1-4])\/([a-z0-9-]+)$/;
const attr = (node, name) =>
  node.props?.find((p) => p.type === 6 && p.name === name)?.value?.content;
function walk(node, predicate, found = []) {
  if (predicate(node)) found.push(node);
  for (const child of node.children || []) walk(child, predicate, found);
  return found;
}
function tree(html) {
  return parse(html, { comments: false, onError() {} });
}
function text(node) {
  if (node.type === 2) return node.content;
  if (
    ['script', 'style'].includes(node.tag) ||
    attr(node, 'style')?.includes('display:none')
  )
    return '';
  return (node.children || []).map(text).join(' ').replace(/\s+/g, ' ').trim();
}
const plain = (html) => text(tree(html));
export function sourceDate(value) {
  const cleaned = String(value || '').trim();
  if (!/^[A-Za-z]+ \d{1,2}, \d{4}$/.test(cleaned)) return null;
  const valueMs = Date.parse(`${cleaned} UTC`);
  return Number.isFinite(valueMs)
    ? new Date(valueMs).toISOString().slice(0, 10)
    : null;
}
export function parseNoticesIndex(html) {
  const root = tree(html);
  const lists = walk(root, (n) => attr(n, 'id') === 'noticeList');
  if (lists.length !== 1) throw new Error('CDC notice index structure changed');
  const rows = [];
  const seen = new Set();
  for (const li of walk(lists[0], (n) => n.tag === 'li')) {
    if (
      walk(
        li,
        (n) =>
          n.tag === 'a' &&
          /\/travel\/notices\//.test(attr(n, 'href') || '') &&
          !pathPattern.test(attr(n, 'href') || ''),
      ).length
    )
      throw new Error('CDC notice link structure changed');
    const links = walk(
      li,
      (n) => n.tag === 'a' && pathPattern.test(attr(n, 'href') || ''),
    );
    if (!links.length) throw new Error('CDC notice entry incomplete');
    const href = attr(links[0], 'href');
    const [, rawLevel, id] = pathPattern.exec(href);
    if (seen.has(id)) throw new Error('Duplicate CDC notice identity');
    seen.add(id);
    const title = text(links[0]);
    const summary = text(
      walk(li, (n) => attr(n, 'class')?.split(' ').includes('summary'))[0] ||
        {},
    )
      .replace(/\s*Destination List:[\s\S]*$/i, '')
      .trim();
    const date = text(
      walk(li, (n) => attr(n, 'class')?.split(' ').includes('date'))[0] || {},
    );
    if (!title || title.length > 500 || summary.length > 4000)
      throw new Error('Invalid CDC notice');
    rows.push({
      id,
      level: Number(rawLevel),
      title,
      summary,
      sourceDate: sourceDate(date),
      sourceUrl: `https://wwwnc.cdc.gov${href}`,
    });
  }
  if (!rows.length || rows.length > LIMIT)
    throw new Error('CDC notice index incomplete or unexpectedly large');
  // Every level heading must remain recognizable, even if it contains no notices.
  for (const level of [1, 2, 3, 4])
    if (!walk(lists[0], (n) => attr(n, 'id') === `level${level}`).length)
      throw new Error('CDC notice levels incomplete');
  return rows;
}

const isList = (node) => ['ul', 'ol'].includes(node.tag);
const itemsOf = (list) =>
  (list.children || []).filter((node) => node.tag === 'li');
const tidy = (value) => value.replace(/\s+([,.;:)])/g, '$1').trim();

/**
 * One bullet in full, in the order CDC wrote it, so a phone number stays with
 * the office it is for. Short bullets under it read as a list of names.
 */
function bullet(item) {
  let said = '';
  let afterList = false;
  for (const node of item.children || []) {
    const part = isList(node)
      ? inOneLine(itemsOf(node).map(bullet))
      : text(node);
    if (!part) continue;
    // What follows a list of names starts apart from its last name.
    said += afterList && !/[.!:,]$/.test(said) ? `. ${part}` : ` ${part}`;
    afterList = isList(node);
  }
  // A footnote's mark means nothing without its footnote.
  return tidy(said.replace(/\s+/g, ' ')).replace(/\s*\*$/, '');
}

/** The items of a list inside a sentence, kept apart where CDC does not. */
function inOneLine(items) {
  const names = items.every((item) => item.length < 60 && !/[.!]$/.test(item));
  return items
    .filter(Boolean)
    .reduce(
      (said, item) =>
        /(?:[.!?:;,]|\b(?:and|or))$/i.test(said)
          ? `${said} ${item}`
          : `${said}${names ? ',' : ';'} ${item}`,
      '',
    )
    .replace(/^[,;] /, '');
}

/**
 * CDC's bullets and paragraphs as they are written, apart from the bullets a
 * sentence such as "If you must travel, you should:" introduces as advice.
 */
function readBullets(root) {
  const points = [];
  const advice = [];
  let said = '';
  const keep = () => {
    if (said) points.push(said);
    said = '';
  };
  (function visit(node) {
    // A box beside the text, such as "What is polio?", is not one of them.
    if (attr(node, 'class')?.split(/\s+/).includes('card')) return;
    if (isList(node)) {
      const items = itemsOf(node).map(bullet).filter(Boolean);
      if (/\bshould\s*:?$/i.test(said)) {
        advice.push(...items);
        said = '';
      } else if (said.endsWith(':')) {
        // The conditions of one sentence are not points of their own.
        said = `${said} ${inOneLine(items)}`;
        keep();
      } else {
        keep();
        points.push(...items);
      }
    } else if (node.tag === 'p') {
      keep();
      said = tidy(text(node));
    } else for (const child of node.children || []) visit(child);
  })(root);
  keep();
  return { points, advice };
}
const BULLETS = 40;
const bounded = (items) =>
  items.filter((item) => item.length <= 3000).slice(0, BULLETS);

export function parseNoticeDetail(html, row) {
  const detailTree = tree(html);
  const headings = walk(detailTree, (n) => /^h[123]$/.test(n.tag || ''));
  const section = (label) => {
    const index = headings.findIndex(
      (n) => text(n).toLowerCase() === label.toLowerCase(),
    );
    return index < 0
      ? ''
      : html.slice(
          headings[index].loc.end.offset,
          headings[index + 1]?.loc.start.offset ?? html.length,
        );
  };
  if (
    !/<\/html\s*>/i.test(html) ||
    !headings.some((n) => text(n) === row.title)
  )
    throw new Error(
      'CDC notice details incomplete or changed during retrieval',
    );
  const reviewDate =
    /Page last reviewed:\s*(?:<[^>]*>\s*)*([A-Za-z]+ \d{1,2}, \d{4})/i.exec(
      html,
    )?.[1];
  // Source current-situation list only. Index search tags and navigation links are never geography.
  const current = section('What is the current situation?');
  const currentRoot = tree(current);
  const lists = walk(currentRoot, (n) => n.tag === 'ul' || n.tag === 'ol');
  const destinations = lists
    .flatMap((list) =>
      (list.children || []).filter((n) => n.tag === 'li').map(text),
    )
    .filter((name) => name && name.length < 100);
  const isGlobal = /^Global\b/i.test(row.title);
  const titleScope = /\bin (.+)$/i.exec(row.title)?.[1] || null;
  const key = section('Key points');
  if (plain(key).length < 20)
    throw new Error('CDC key points missing or incomplete');
  const keyTree = tree(key);
  const keyItems = walk(keyTree, (n) => n.tag === 'li')
    .slice(0, 3)
    .map(text);
  const bullets = readBullets(keyTree);
  // Some global notices give the advice a heading of its own.
  const asked = headings.find((node) =>
    /^what can travelers do\b/i.test(text(node)),
  );
  const answered = asked ? readBullets(tree(section(text(asked)))) : null;
  // Country lists must actually be introduced as current destinations, not protective advice.
  const currentIsGeography =
    /(?:countries|destinations).*(?:listed|following)|(?:following|listed).*(?:countries|destinations)/i.test(
      plain(current).slice(0, 700),
    );
  const nestedDestinations = walk(keyTree, (n) => n.tag === 'li').flatMap(
    (item) => {
      const introductory = (item.children || [])
        .filter((n) => !['ul', 'ol'].includes(n.tag))
        .map(text)
        .join(' ');
      return /(?:following|listed) countries/i.test(introductory)
        ? (item.children || [])
            .filter((n) => ['ul', 'ol'].includes(n.tag))
            .flatMap((list) =>
              (list.children || []).filter((n) => n.tag === 'li').map(text),
            )
        : [];
    },
  );
  const explicit = [
    ...new Set(currentIsGeography ? destinations : nestedDestinations),
  ].filter((name) => name.length < 100);
  if (currentIsGeography && !explicit.length)
    throw new Error('CDC destination list incomplete');
  if (
    ['dengue-global', 'global-polio', 'diphtheria-sub-saharan-africa'].includes(
      row.id,
    ) &&
    !explicit.length
  )
    throw new Error('CDC known destination-list structure changed');
  return {
    ...row,
    reviewDate: sourceDate(reviewDate),
    advice: keyItems.filter((t) => t.length <= 3000),
    keyPoints: bounded(bullets.points),
    travelerAdvice: bounded([
      ...bullets.advice,
      ...(answered ? [...answered.points, ...answered.advice] : []),
    ]),
    destinationNames: explicit,
    titleScope,
    global: isGlobal,
    geographyEvidence: explicit.length
      ? 'Individual notice current-situation destination list'
      : titleScope
        ? 'Individual notice title; geographic qualifications remain in summary'
        : 'No specific destination list confirmed',
    geographicScope: row.summary,
    status: 'Currently listed by CDC',
  };
}

// This explicit source statement is different from disappearance or a failed detail.
function removedNotice(row) {
  return /^This notice has been removed\.?$/i.test(row.summary.trim())
    ? {
        ...row,
        reviewDate: null,
        advice: [],
        keyPoints: [],
        travelerAdvice: [],
        destinationNames: [],
        titleScope: null,
        global: /^Global\b/i.test(row.title),
        geographyEvidence: 'CDC listing explicitly marks this notice removed',
        geographicScope: row.summary,
        status: 'Removed by CDC',
      }
    : null;
}

const boundedText = (value, max) =>
  typeof value === 'string' && value.length <= max;
const nullableDate = (value) =>
  value === null ||
  (typeof value === 'string' &&
    /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    Number.isFinite(Date.parse(value)) &&
    new Date(value).toISOString().slice(0, 10) === value);
const textArray = (value, maxItems, maxText) =>
  Array.isArray(value) &&
  value.length <= maxItems &&
  value.every((item) => boundedText(item, maxText));
const recordFields = [
  'id',
  'level',
  'title',
  'summary',
  'sourceDate',
  'sourceUrl',
  'reviewDate',
  'advice',
  'keyPoints',
  'travelerAdvice',
  'destinationNames',
  'titleScope',
  'global',
  'geographyEvidence',
  'geographicScope',
  'status',
];

// Disk data is untrusted input. Accept only the complete, versioned public contract.
function validatedSnapshot(document, now) {
  const snapshot = document?.snapshot;
  if (
    document?.version !== 1 ||
    !snapshot ||
    snapshot.complete !== true ||
    snapshot.stale !== false ||
    snapshot.sourceUrl !== CDC_NOTICES_URL ||
    typeof snapshot.retrievedAt !== 'string' ||
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(
      snapshot.retrievedAt,
    ) ||
    !Number.isFinite(Date.parse(snapshot.retrievedAt)) ||
    new Date(snapshot.retrievedAt).toISOString() !== snapshot.retrievedAt ||
    Date.parse(snapshot.retrievedAt) > now ||
    !Array.isArray(snapshot.records) ||
    !snapshot.records.length ||
    snapshot.records.length > 1000
  )
    throw new Error('Invalid CDC notice cache');
  const ids = new Set();
  const records = snapshot.records.map((record) => {
    if (
      !record ||
      !/^[a-z0-9-]+$/.test(record.id) ||
      !boundedText(record.id, 500) ||
      ids.has(record.id) ||
      ![1, 2, 3, 4].includes(record.level) ||
      !boundedText(record.title, 500) ||
      !record.title ||
      !boundedText(record.summary, 4000) ||
      record.sourceUrl !==
        `${CDC_NOTICES_URL}/level${record.level}/${record.id}` ||
      !nullableDate(record.sourceDate) ||
      !nullableDate(record.reviewDate) ||
      !textArray(record.advice, 3, 3000) ||
      // A copy saved before these were read has neither.
      !textArray(record.keyPoints ?? [], BULLETS, 3000) ||
      !textArray(record.travelerAdvice ?? [], BULLETS, 3000) ||
      !textArray(record.destinationNames, 250, 100) ||
      !(record.titleScope === null || boundedText(record.titleScope, 500)) ||
      typeof record.global !== 'boolean' ||
      !boundedText(record.geographyEvidence, 500) ||
      !boundedText(record.geographicScope, 4000) ||
      ![
        'Currently listed by CDC',
        'No longer listed by CDC',
        'Removed by CDC',
      ].includes(record.status)
    )
      throw new Error('Invalid CDC notice cache record');
    ids.add(record.id);
    return Object.fromEntries(
      recordFields.map((key) => [
        key,
        ['keyPoints', 'travelerAdvice'].includes(key)
          ? (record[key] ?? [])
          : record[key],
      ]),
    );
  });
  return {
    sourceUrl: CDC_NOTICES_URL,
    retrievedAt: snapshot.retrievedAt,
    complete: true,
    stale: false,
    records,
  };
}

async function saveSnapshot(cachePath, snapshot) {
  const bytes = JSON.stringify({ version: 1, snapshot });
  if (Buffer.byteLength(bytes) > CACHE_LIMIT)
    throw new Error('CDC notice cache too large');
  await mkdir(dirname(cachePath), { recursive: true });
  const temporary = `${cachePath}.${randomUUID()}.tmp`;
  try {
    await writeFile(temporary, bytes, { flag: 'wx' });
    await rename(temporary, cachePath);
  } finally {
    await unlink(temporary).catch(() => {});
  }
}

export function createTravelNoticesService({
  fetchImpl = fetch,
  now = Date.now,
  cachePath = null,
} = {}) {
  let cached = null,
    pending = null,
    loaded = null;
  function load() {
    if (!loaded)
      loaded = (async () => {
        if (!cachePath) return;
        try {
          if ((await stat(cachePath)).size > CACHE_LIMIT) return;
          const bytes = await readFile(cachePath);
          if (bytes.length > CACHE_LIMIT) return;
          cached = validatedSnapshot(JSON.parse(bytes.toString('utf8')), now());
        } catch {
          // Missing, corrupt or incompatible cache cannot stand in for a complete source retrieval.
        }
      })();
    return loaded;
  }
  async function html(url, signal) {
    const parsed = new URL(url);
    if (
      parsed.origin !== 'https://wwwnc.cdc.gov' ||
      !(url === CDC_NOTICES_URL || pathPattern.test(parsed.pathname)) ||
      parsed.search
    )
      throw new Error('Invalid CDC source');
    const response = await fetchImpl(url, {
      redirect: 'error',
      signal: AbortSignal.any([signal, AbortSignal.timeout(20_000)]),
    });
    if (!response.ok) throw new Error('CDC source unavailable');
    const value = await response.text();
    if (value.length > 3_000_000) throw new Error('CDC response too large');
    return value;
  }
  async function acquire() {
    const signal = AbortSignal.timeout(75_000);
    const index = parseNoticesIndex(await html(CDC_NOTICES_URL, signal));
    const records = new Array(index.length);
    let cursor = 0;
    // Three bounded workers. Any detail failure keeps the previous complete snapshot.
    const results = await Promise.allSettled(
      Array.from({ length: 3 }, async () => {
        while (cursor < index.length) {
          signal.throwIfAborted();
          const i = cursor++;
          records[i] =
            removedNotice(index[i]) ||
            parseNoticeDetail(await html(index[i].sourceUrl, signal), index[i]);
        }
      }),
    );
    if (results.some((r) => r.status === 'rejected'))
      throw new Error('CDC detail retrieval incomplete');
    if (
      records.some(
        (record) =>
          record.status === 'Currently listed by CDC' &&
          cached?.records.find((old) => old.id === record.id)?.destinationNames
            .length &&
          !record.destinationNames.length,
      )
    )
      throw new Error('CDC destination-list removal requires validation');
    const currentIds = new Set(records.map((r) => r.id));
    const removed = (cached?.records || [])
      .filter((r) => !currentIds.has(r.id))
      .map((r) => ({
        ...r,
        status:
          r.status === 'Removed by CDC' ? r.status : 'No longer listed by CDC',
      }));
    // This is a collection check, never an assertion that the health threat resolved.
    const result = {
      sourceUrl: CDC_NOTICES_URL,
      retrievedAt: new Date(now()).toISOString(),
      complete: true,
      stale: false,
      records: [...records, ...removed].slice(0, 1000),
    };
    const validated = validatedSnapshot(
      { version: 1, snapshot: result },
      now(),
    );
    if (cachePath) {
      try {
        await saveSnapshot(cachePath, validated);
      } catch {
        throw new Error('CDC notice persistence failed');
      }
    }
    cached = validated;
    return validated;
  }
  return {
    async get() {
      await load();
      if (cached && now() - Date.parse(cached.retrievedAt) < TTL) return cached;
      if (pending) return pending;
      pending = acquire()
        .catch((error) => {
          if (!cached || now() - Date.parse(cached.retrievedAt) > MAX_STALE)
            throw error;
          return {
            ...cached,
            stale: true,
            warning:
              error.message === 'CDC notice persistence failed'
                ? 'The new CDC retrieval could not be saved; showing the last saved complete retrieval.'
                : 'CDC refresh failed or incomplete; showing last complete retrieval. Missing updates do not establish an absence of travel risks.',
          };
        })
        .finally(() => {
          pending = null;
        });
      return pending;
    },
  };
}

export function healthScopeTravelNoticesPlugin({ enabled = false } = {}) {
  const service = createTravelNoticesService({ cachePath: CACHE_PATH });
  return {
    name: 'healthscope-travel-notices',
    configureServer(server) {
      if (!enabled) return;
      server.middlewares.use(async (req, res, next) => {
        const url = new URL(req.url, 'http://localhost');
        if (url.pathname !== '/api/healthscope/travel-notices') return next();
        if (
          req.method !== 'GET' ||
          !isLocalHealthScopeRequest(req) ||
          url.search
        ) {
          res.writeHead(403);
          res.end();
          return;
        }
        try {
          const value = await service.get();
          res.writeHead(200, {
            'Content-Type': 'application/json',
            'Cache-Control': 'no-store',
            'X-Content-Type-Options': 'nosniff',
          });
          res.end(JSON.stringify(value));
        } catch {
          res.writeHead(503, {
            'Content-Type': 'application/json',
            'Cache-Control': 'no-store',
          });
          res.end(
            JSON.stringify({
              error:
                'CDC notice retrieval unavailable or incomplete; no complete snapshot is available.',
            }),
          );
        }
      });
    },
  };
}
