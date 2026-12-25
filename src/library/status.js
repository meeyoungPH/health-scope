/**
 * Feeds that say whether infrastructure is working now (format `status`).
 * Each has its own shape and none carries map positions with its status, or
 * needs its dates read out of the notice, so each has a small reader here.
 * A record whose time has passed, or has not come, is left out. Pure: the
 * caller fetches, first the feed and then, when asked, the positions.
 */
import { borderPort } from './borderPorts.js';

const HOUR = 3_600_000;
const list = (value) => (Array.isArray(value) ? value : []);
const clean = (value) =>
  String(value ?? '')
    .replace(/\s+/g, ' ')
    .trim();
const point = (coordinates, properties) => ({
  type: 'Feature',
  geometry: { type: 'Point', coordinates },
  properties,
});

function parseJson(text) {
  try {
    return JSON.parse(text);
  } catch {
    throw new Error('status feed is not JSON');
  }
}

/** Positions from an ArcGIS answer, by one field. */
function positionsBy(text, field) {
  const features = parseJson(text)?.features;
  if (!Array.isArray(features)) throw new Error('positions did not answer');
  return new Map(
    features
      .filter(({ geometry }) => geometry?.coordinates)
      .map((feature) => [clean(feature.properties?.[field]), feature]),
  );
}

// --- FAA airports -----------------------------------------------------

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const blocks = (xml, tag) =>
  [
    ...xml.matchAll(
      new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag}>`, 'g'),
    ),
  ].map(([, body]) => body);
const tagText = (xml, tag) =>
  clean(blocks(xml, tag)[0]).replace(
    /&(amp|lt|gt|quot|apos);/g,
    (_, name) => ENTITIES[name],
  );

/** A notice's own times: YYMMDDHHMM, UTC. */
function noticeTime(digits) {
  const [year, month, day, hour, minute] = digits.match(/\d\d/g).map(Number);
  return Date.UTC(2000 + year, month - 1, day, hour, minute);
}

/**
 * Whether an FAA closure notice shuts the whole airport at this moment. Most
 * only turn away some aircraft ("CLSD TO NON SKED TRANSIENT GA"), and some
 * hold for set hours each day ("CLSD DLY 0700-1415", UTC). The feed's Start
 * and Reopen carry no year, so the notice's own times are read.
 * @returns {{ until: string }|null}
 */
export function airportClosure(reason, now) {
  const text = clean(reason).toUpperCase();
  const closed = /\bAD AP CLSD\b(.*)$/.exec(text);
  if (!closed || /^ TO\b/.test(closed[1])) return null;
  const span = /(\d{10})-(?:(\d{10})(?:EST)?|PERM)\s*$/.exec(text);
  if (!span) return null;
  const [, starts, ends] = span;
  const end = ends ? noticeTime(ends) : null;
  if (noticeTime(starts) > now || (end !== null && end < now)) return null;
  const hours = /\b(\d{2})(\d{2})-(\d{2})(\d{2})\b/.exec(
    closed[1].replace(span[0], ''),
  );
  if (hours) {
    const [from, to] = [
      Number(hours[1]) * 60 + Number(hours[2]),
      Number(hours[3]) * 60 + Number(hours[4]),
    ];
    const at = new Date(now);
    const minute = at.getUTCHours() * 60 + at.getUTCMinutes();
    const within =
      from <= to
        ? minute >= from && minute < to
        : minute >= from || minute < to;
    if (!within) return null;
    const left = (to - minute + 1440) % 1440;
    const reopens = now - (now % 60_000) + left * 60_000;
    return { until: new Date(reopens).toISOString() };
  }
  return { until: end === null ? '' : new Date(end).toISOString() };
}

const AIRPORT_ORDER = [
  'Closed',
  'Ground stop',
  'Ground delay',
  'Arrival or departure delay',
];

function faaRecords(text, now) {
  if (!/<AIRPORT_STATUS_INFORMATION[\s>]/.test(text))
    throw new Error('not the FAA airport status feed');
  const updated = Date.parse(tagText(text, 'Update_Time'));
  if (!Number.isFinite(updated) || now - updated > 2 * HOUR)
    throw new Error('FAA airport status is out of date');
  const events = [];
  const add = (body, status, detail, until = '') =>
    events.push({
      code: tagText(body, 'ARPT').toUpperCase(),
      status,
      detail,
      until,
      reason: tagText(body, 'Reason'),
    });
  for (const group of blocks(text, 'Ground_Stop_List'))
    for (const body of blocks(group, 'Program')) {
      const end = tagText(body, 'End_Time');
      add(body, 'Ground stop', end ? `Until ${end}` : '');
    }
  for (const group of blocks(text, 'Ground_Delay_List'))
    for (const body of blocks(group, 'Ground_Delay'))
      add(
        body,
        'Ground delay',
        `Average ${tagText(body, 'Avg')}, longest ${tagText(body, 'Max')}`,
      );
  for (const group of blocks(text, 'Arrival_Departure_Delay_List'))
    for (const body of blocks(group, 'Delay')) {
      const type = /<Arrival_Departure[^>]*Type="(\w+)"/.exec(body)?.[1];
      add(
        body,
        'Arrival or departure delay',
        clean(
          `${type ?? 'Delay'}: ${tagText(body, 'Min')} to ${tagText(body, 'Max')}`,
        ),
      );
    }
  for (const group of blocks(text, 'Airport_Closure_List'))
    for (const body of blocks(group, 'Airport')) {
      const closure = airportClosure(tagText(body, 'Reason'), now);
      if (closure) add(body, 'Closed', '', closure.until);
    }
  // One dot an airport: its most serious event leads and the rest are listed.
  const airports = new Map();
  for (const event of events) {
    if (!/^[A-Z0-9]{3,4}$/.test(event.code)) continue;
    airports.set(event.code, [...(airports.get(event.code) ?? []), event]);
  }
  return [...airports.values()].map((all) => {
    const [lead, ...rest] = all.sort(
      (a, b) =>
        AIRPORT_ORDER.indexOf(a.status) - AIRPORT_ORDER.indexOf(b.status),
    );
    return {
      ...lead,
      also: rest
        .map(({ status, detail }) =>
          detail ? `${status} (${detail})` : status,
        )
        .join('; '),
      updated: new Date(updated).toISOString(),
    };
  });
}

const faaAirports = {
  read: (text, { now }) => faaRecords(text, now),
  // Only the airports in the news today, so the answer stays small.
  positions: (records) => ({
    where: `SITE_TYPE_CODE = 'A' AND ARPT_ID IN (${records.map(({ code }) => `'${code}'`).join(',')})`,
    outFields: 'ARPT_ID,ARPT_NAME,CITY,STATE_CODE',
  }),
  place(records, text) {
    const airports = positionsBy(text, 'ARPT_ID');
    return records.map((record) => {
      const airport = airports.get(record.code);
      if (!airport) return null;
      const { ARPT_NAME, CITY, STATE_CODE } = airport.properties;
      return point(airport.geometry.coordinates, {
        airport: `${clean(ARPT_NAME)} (${record.code})`,
        city: CITY,
        state: STATE_CODE,
        ...record,
      });
    });
  },
};

// --- CBP border crossings ---------------------------------------------

/** A wait older than this says nothing about the line now. */
const WAIT_CURRENT_MS = 3 * HOUR;
const ZONE_HOURS = { E: 5, C: 6, M: 7, P: 8 };

/**
 * When a wait was measured: "At 9:00 pm PST" names no day, so it is the last
 * time that clock read so.
 * @returns {number|null}
 */
export function waitMeasuredAt(text, now) {
  const match =
    /^At (?:(\d{1,2}):(\d{2}) (am|pm)|(Midnight|Noon)) ([ECMP])([SD])T$/i.exec(
      clean(text),
    );
  if (!match) return null;
  const [, h, m, half, word, zone, season] = match;
  const hour = word
    ? /noon/i.test(word)
      ? 12
      : 0
    : (Number(h) % 12) + (/pm/i.test(half) ? 12 : 0);
  const offset =
    (ZONE_HOURS[zone.toUpperCase()] - (/d/i.test(season) ? 1 : 0)) * HOUR;
  const local = new Date(now - offset);
  let at =
    Date.UTC(
      local.getUTCFullYear(),
      local.getUTCMonth(),
      local.getUTCDate(),
      hour,
      Number(m ?? 0),
    ) + offset;
  // A clock a few minutes ahead of ours is not yesterday's.
  if (at > now + 10 * 60_000) at -= 24 * HOUR;
  return at;
}

function currentWait(lanes, now) {
  const at = waitMeasuredAt(lanes?.update_time, now);
  const minutes = clean(lanes?.delay_minutes);
  if (at === null || now - at > WAIT_CURRENT_MS || !/^\d+$/.test(minutes))
    return null;
  return { minutes: Number(minutes), at };
}

const longest = (waits) =>
  waits.reduce((a, b) => (!a || (b && b.minutes > a.minutes) ? b : a), null);

function borderStatus(crossings, wait) {
  if (crossings.every(({ closed }) => closed)) return 'Closed';
  if (!wait) return 'Open, no current wait time';
  if (wait.minutes >= 60) return 'Open, wait of 60 minutes or more';
  if (wait.minutes >= 30) return 'Open, wait of 30 to 59 minutes';
  return 'Open, wait under 30 minutes';
}

const cbpBorder = {
  read(text, { now }) {
    const rows = parseJson(text);
    if (!Array.isArray(rows) || !rows.length)
      throw new Error('not the CBP border wait feed');
    const ports = new Map();
    let unplaced = 0;
    for (const row of rows) {
      const port = borderPort(row?.port_number);
      if (!port) {
        unplaced += 1;
        continue;
      }
      const crossing = {
        name: clean(row.crossing_name) || clean(row.port_name),
        closed: clean(row.port_status).toLowerCase() === 'closed',
        cars: currentWait(row.passenger_vehicle_lanes?.standard_lanes, now),
        trucks: currentWait(row.commercial_vehicle_lanes?.standard_lanes, now),
        walkers: currentWait(row.pedestrian_lanes?.standard_lanes, now),
      };
      if (!ports.has(port.code))
        ports.set(port.code, { port, border: row.border, crossings: [] });
      ports.get(port.code).crossings.push(crossing);
    }
    const features = [...ports.values()].map(({ port, border, crossings }) => {
      const open = crossings.filter(({ closed }) => !closed);
      const waits = open.flatMap(({ cars, trucks, walkers }) =>
        [cars, trucks, walkers].filter(Boolean),
      );
      const cars = longest(open.map(({ cars: wait }) => wait));
      const trucks = longest(open.map(({ trucks: wait }) => wait));
      const walkers = longest(open.map(({ walkers: wait }) => wait));
      const said = (wait) => (wait ? `${wait.minutes} minutes` : '');
      return point(port.coordinates, {
        port: port.name,
        border: clean(border),
        status: borderStatus(crossings, cars),
        car_wait: said(cars),
        truck_wait: said(trucks),
        walking_wait: said(walkers),
        closed_crossings: crossings
          .filter(({ closed }) => closed)
          .map(({ name }) => name)
          .join('; '),
        crossings: open
          .filter(({ cars: wait }) => wait)
          .map(({ name, cars: wait }) => `${name}: ${wait.minutes} minutes`)
          .join('; '),
        // The oldest wait shown, so the card never looks newer than it is.
        ...(waits.length
          ? {
              updated: new Date(
                Math.min(...waits.map(({ at }) => at)),
              ).toISOString(),
            }
          : {}),
      });
    });
    return { features, unplaced };
  },
};

// --- NRC reactors -----------------------------------------------------

const nrcReactors = {
  read(text) {
    const [head, ...lines] = text.trim().split(/\r?\n/);
    if (clean(head) !== 'ReportDt|Unit|Power')
      throw new Error('not the NRC reactor status report');
    const days = lines.map((line) => {
      const [stamp, unit, power] = line.split('|');
      const [, month, day, year] =
        /^(\d{1,2})\/(\d{1,2})\/(\d{4})/.exec(stamp) ?? [];
      return {
        reported: year
          ? `${year}-${month.padStart(2, '0')}-${day.padStart(2, '0')}`
          : '',
        reactor: clean(unit),
        power: /^\s*\d+\s*$/.test(power ?? '') ? Number(power) : null,
      };
    });
    const latest = days.reduce(
      (max, { reported }) => (reported > max ? reported : max),
      '',
    );
    return days.filter(
      ({ reported, reactor, power }) =>
        latest && reported === latest && reactor && power !== null,
    );
  },
  positions: () => ({
    where: '1=1',
    outFields: 'reactor_name,power_plant,county,state_name',
  }),
  place(records, text) {
    const reactors = positionsBy(text, 'reactor_name');
    return records.map((record) => {
      const reactor = reactors.get(record.reactor);
      if (!reactor) return null;
      const { power_plant, county, state_name } = reactor.properties;
      return point(reactor.geometry.coordinates, {
        ...record,
        plant: power_plant,
        county,
        state: state_name,
      });
    });
  },
};

// --- Coast Guard bridges ----------------------------------------------

const CLOSURE = 'Closure (Scheduled Or Emergency)';

/** The days a notice's own text gives, which can be narrower than its record. */
function noticeSpan(text) {
  const match =
    /From:\s*(\d{4}-\d{2}-\d{2})\s*To:\s*(\d{4}-\d{2}-\d{2}|Until Further Notice)?/i.exec(
      text,
    );
  if (!match) return {};
  return {
    from: Date.parse(match[1]),
    // Through the end of that day in the westernmost US time zone.
    to: /^\d/.test(match[2] ?? '')
      ? Date.parse(match[2]) + 34 * HOUR
      : undefined,
  };
}

/** The bridge a notice is about: its own line, or named in the text. */
function bridgeName(text) {
  const line = /Bridge Name:[ \t]*([^\r\n]+)/i.exec(text)?.[1];
  if (line) return clean(line);
  const named =
    /\b((?:[A-Z0-9][\w.'&/-]*|\([\w -]+\))(?: (?:[A-Z0-9][\w.'&/-]*|\([\w -]+\))){0,6} (?:Drawbridge|Bridge))\b(?! Closure)/.exec(
      clean(text),
    )?.[1];
  // "Contact the Coast Guard Bridge Office" names no bridge.
  return /Coast Guard/i.test(named) ? '' : clean(named).replace(/^The /, '');
}

const uscgBridges = {
  read(text, { now }) {
    const notices = parseJson(text)?.features;
    if (!Array.isArray(notices)) throw new Error('not the bridge notice feed');
    return {
      features: notices.flatMap(({ geometry, properties }) => {
        const {
          TYPE,
          STATUS,
          BEGIN_DATE,
          END_DATE,
          MODIFIED_DATE,
          WATERWAY_NAME,
          DESCRIPTION,
        } = properties ?? {};
        if (TYPE !== CLOSURE || STATUS !== 'Approved') return [];
        const said = noticeSpan(String(DESCRIPTION ?? ''));
        const starts = Math.max(BEGIN_DATE ?? 0, said.from ?? 0);
        const ends = Math.min(END_DATE ?? Infinity, said.to ?? Infinity);
        if (starts > now || ends < now) return [];
        const bridge = bridgeName(String(DESCRIPTION ?? ''));
        const waterway = clean(WATERWAY_NAME);
        return [
          {
            type: 'Feature',
            geometry,
            properties: {
              bridge: bridge || `Bridge on ${waterway || 'a US waterway'}`,
              waterway,
              notice: clean(DESCRIPTION),
              ends: Number.isFinite(ends) ? new Date(ends).toISOString() : '',
              ...(MODIFIED_DATE
                ? { updated: new Date(MODIFIED_DATE).toISOString() }
                : {}),
            },
          },
        ];
      }),
    };
  },
};

const READERS = {
  'faa-airports': faaAirports,
  'cbp-border': cbpBorder,
  'nrc-reactors': nrcReactors,
  'uscg-bridges': uscgBridges,
};

/** Which readers exist and which need positions, for the manifest's test. */
export const readersAndPlaces = () =>
  Object.entries(READERS).map(([name, { positions }]) => [
    name,
    Boolean(positions),
  ]);

/**
 * Read one status feed into point features.
 * @param {{ reader: string, places?: string }} source
 * @param {{ now: number, readFeed: () => Promise<string>, readPlaces: (query: Record<string,string>) => Promise<string> }} context
 * @returns {Promise<{ features: object[], partial: boolean }>} `partial` when
 *   a record's position is not known, so it is missing from the map.
 */
export async function readStatusFeed(source, { now, readFeed, readPlaces }) {
  const reader = READERS[source.reader];
  const result = reader.read(await readFeed(), { now });
  if (!reader.positions)
    return { features: result.features, partial: result.unplaced > 0 };
  if (!list(result).length) return { features: [], partial: false };
  const placed = reader.place(
    result,
    await readPlaces(reader.positions(result)),
  );
  const features = placed.filter(Boolean);
  if (!features.length) throw new Error('no status record has a position');
  return { features, partial: features.length < placed.length };
}
