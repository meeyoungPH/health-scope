/**
 * The conditions a reader follows and what they have already seen of them,
 * kept in this browser only. Nothing is sent anywhere.
 */
const KEY = 'healthscope.conditions';
/** Coming back sooner than this is the same visit, such as a reload. */
export const VISIT_MS = 60 * 60_000;

const words = (value) =>
  String(value ?? '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .split(/[^a-z0-9]+/)
    .filter(Boolean);

/** Whether a source record is about a condition, by every word of its name. */
export function isAbout(record, condition) {
  const named = words(
    [record.title, record.type, record.subtype, record.category].join(' '),
  );
  const asked = words(condition);
  return (
    asked.length > 0 &&
    asked.every((word) => named.some((name) => name.startsWith(word)))
  );
}

/** What changes when a source updates a record. */
const stamp = (record) =>
  String(
    record.submissionRaw ??
      record.publicationUpdateTime ??
      record.observations?.at(-1)?.sourceAlertLevel ??
      '',
  );

const visitOf = (value) =>
  Number.isFinite(value?.at) && value.seen && typeof value.seen === 'object'
    ? { at: value.at, seen: { ...value.seen } }
    : null;

/**
 * @param {Storage | null} storage A browser that keeps nothing still works
 *   until it is closed.
 */
export function createConditions({ storage, now = () => Date.now() } = {}) {
  let names = [];
  let last = null;
  let current = null;
  try {
    const kept = JSON.parse(storage?.getItem(KEY) ?? 'null');
    if (Array.isArray(kept?.names))
      names = kept.names.filter((name) => typeof name === 'string' && name);
    last = visitOf(kept?.last);
    current = visitOf(kept?.current);
  } catch {
    // Unreadable notes are the same as none.
  }
  if (current && now() - current.at > VISIT_MS) {
    last = current;
    current = null;
  }
  current ??= { at: now(), seen: { ...last?.seen } };

  function save() {
    try {
      storage?.setItem(KEY, JSON.stringify({ names, last, current }));
      return Boolean(storage);
    } catch {
      return false;
    }
  }

  return {
    get names() {
      return [...names];
    },
    /** When the visit before this one was, or null on a first visit. */
    get lastVisit() {
      return last?.at ?? null;
    },
    add(name, records = []) {
      const clean = String(name).trim().replace(/\s+/g, ' ');
      if (
        !words(clean).length ||
        names.some((known) => known.toLowerCase() === clean.toLowerCase())
      )
        return false;
      names = [...names, clean];
      // What is there already is not news the first time it is followed.
      for (const record of records)
        if (isAbout(record, clean)) {
          if (last) last.seen[record.key] ??= stamp(record);
          current.seen[record.key] = stamp(record);
        }
      save();
      return true;
    },
    remove(name) {
      names = names.filter((known) => known !== name);
      save();
    },
    /** Remember these as seen on this visit. False when nothing can be kept. */
    see(records) {
      current.at = now();
      for (const record of records) current.seen[record.key] = stamp(record);
      return save();
    },
    /** Whether a record is new or updated since the visit before this one. */
    isNew: (record) => Boolean(last) && last.seen[record.key] !== stamp(record),
  };
}
