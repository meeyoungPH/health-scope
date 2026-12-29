/**
 * What an opened threat's answer says of the threat itself, in its source's
 * own words and dates. It draws no conclusion of its own.
 */
import { libraryFeatureTime } from '../library/formats.js';
import { CDC_LISTED } from './model.js';
import { LEVELS } from './travelNoticesModel.js';

const day = (value) => {
  const time = Date.parse(value ?? '');
  return Number.isFinite(time)
    ? new Date(time).toLocaleDateString('en-US', {
        month: 'short',
        day: 'numeric',
        year: 'numeric',
        timeZone: 'UTC',
      })
    : '';
};
const sentence = (text) => text.charAt(0) + text.slice(1).toLowerCase();
const happening = (text) => ({
  id: 'happening',
  label: 'What is happening',
  text,
});

function aboutNotice({ notice }) {
  // A copy saved by an earlier version holds the first points alone.
  const points = notice.keyPoints?.length ? notice.keyPoints : notice.advice;
  const listed = !notice.status || notice.status === CDC_LISTED;
  return {
    state: sentence(LEVELS[notice.level].label),
    parts: [
      points?.length
        ? { id: 'points', label: 'CDC’s key points', items: points }
        : notice.summary && happening(notice.summary),
      notice.travelerAdvice?.length && {
        id: 'advice',
        label: 'What CDC advises travelers',
        items: notice.travelerAdvice,
      },
    ].filter(Boolean),
    gap: listed
      ? ''
      : `${notice.status}. That does not show that the risk has ended.`,
    action: 'Open the CDC notice',
    records: false,
  };
}

function aboutDisaster(record, level) {
  const latest = record.observations?.at(-1) ?? {};
  const from = day(latest.fromDateRaw);
  const to = day(latest.toDateRaw);
  return {
    state: level ? `GDACS ${level} alert` : 'No GDACS level given',
    parts: [
      happening(
        [
          from && to && from !== to
            ? `Reported from ${from} to ${to}.`
            : from && `Reported from ${from}.`,
          'GDACS does not confirm whether it is still going on.',
        ]
          .filter(Boolean)
          .join(' '),
      ),
    ],
    action: 'Open the GDACS report',
    records: true,
  };
}

function aboutAnimals({ detail, records }) {
  const statuses = [
    ...new Set(records.map(({ status }) => status).filter(Boolean)),
  ];
  const newest = records
    .map(({ submissionRaw }) => submissionRaw)
    .filter(Boolean)
    .sort()
    .at(-1);
  return {
    state: detail[0],
    parts: [
      happening(
        [
          newest && `Latest report ${day(String(newest).slice(0, 10))}.`,
          statuses.length &&
            `Status given to WAHIS: ${statuses.join(', ').toLowerCase()}.`,
          'These are reports in animals. They do not say whether people are ill.',
        ]
          .filter(Boolean)
          .join(' '),
      ),
    ],
    action: 'Open the WAHIS report',
    records: true,
  };
}

function aboutAlerts({ alerts, level }) {
  const ends = alerts
    .map(({ properties }) => libraryFeatureTime(properties, 'End_'))
    .filter(Boolean);
  const clock = (time) =>
    new Date(time).toLocaleString('en-US', {
      weekday: 'short',
      hour: 'numeric',
      minute: '2-digit',
      timeZoneName: 'short',
    });
  const count = alerts.length;
  return {
    state: `${level} severity`,
    parts: [
      happening(
        [
          count > 1
            ? `${count} alerts are in force.`
            : 'One alert is in force.',
          ends.length &&
            (count > 1
              ? `The first ends ${clock(Math.min(...ends))}.`
              : `It ends ${clock(ends[0])}.`),
        ]
          .filter(Boolean)
          .join(' '),
      ),
    ],
    action: 'Open National Weather Service alerts',
    records: false,
  };
}

/**
 * @returns {{ state: string, parts: { id: string, label: string,
 *   text?: string, items?: string[] }[], gap?: string, action: string,
 *   records: boolean }} `records`: whether a full source record can be shown.
 */
export function aboutThreat(threat) {
  if (threat.alerts) return aboutAlerts(threat);
  const [record] = threat.records;
  if (record.notice) return aboutNotice(record);
  return record.source === 'GDACS'
    ? aboutDisaster(record, threat.level)
    : aboutAnimals(threat);
}
