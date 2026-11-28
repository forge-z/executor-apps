/** Datas em America/Sao_Paulo: port de parse_published, collection_window e in_window (triage.py). */

import { BATCH_HOUR, SLACK_HOURS, TIMEZONE } from "./config.js";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

const PARTS = new Intl.DateTimeFormat("en-CA", {
  timeZone: TIMEZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hourCycle: "h23",
  weekday: "short",
});

export interface BrtParts {
  y: number;
  m: number;
  d: number;
  hh: number;
  mm: number;
  ss: number;
  weekday: number;
  offsetMin: number;
}

const WEEKDAYS: Record<string, number> = {
  Mon: 0,
  Tue: 1,
  Wed: 2,
  Thu: 3,
  Fri: 4,
  Sat: 5,
  Sun: 6,
};

export function brtParts(ms: number): BrtParts {
  const raw: Record<string, string> = {};
  for (const p of PARTS.formatToParts(new Date(ms))) raw[p.type] = p.value;
  const y = Number(raw.year),
    m = Number(raw.month),
    d = Number(raw.day);
  const hh = Number(raw.hour),
    mm = Number(raw.minute),
    ss = Number(raw.second);
  const asUtc = Date.UTC(y, m - 1, d, hh, mm, ss);
  const offsetMin = Math.round((asUtc - Math.floor(ms / 1000) * 1000) / 60_000);
  return {
    y,
    m,
    d,
    hh,
    mm,
    ss,
    weekday: WEEKDAYS[raw.weekday ?? "Mon"] ?? 0,
    offsetMin,
  };
}

const pad = (n: number, w = 2) => String(Math.abs(n)).padStart(w, "0");

export function brtDate(ms: number): string {
  const p = brtParts(ms);
  return `${pad(p.y, 4)}-${pad(p.m)}-${pad(p.d)}`;
}

/** isoformat(timespec="seconds") no fuso de São Paulo. */
export function isoBrt(ms: number): string {
  const p = brtParts(ms);
  const sign = p.offsetMin < 0 ? "-" : "+";
  const off = Math.abs(p.offsetMin);
  return `${pad(p.y, 4)}-${pad(p.m)}-${pad(p.d)}T${pad(p.hh)}:${pad(p.mm)}:${pad(p.ss)}${sign}${pad(Math.floor(off / 60))}:${pad(off % 60)}`;
}

/** Instante do horário de parede (y-m-d hh:mm:ss) em São Paulo. */
export function brtWallToMs(
  y: number,
  m: number,
  d: number,
  hh = 0,
  mm = 0,
  ss = 0,
): number {
  const guess = Date.UTC(y, m - 1, d, hh, mm, ss);
  let ms = guess - brtParts(guess).offsetMin * 60_000;
  ms = guess - brtParts(ms).offsetMin * 60_000;
  return ms;
}

export function addDays(day: string, n: number): string {
  const [y, m, d] = day.split("-").map(Number) as [number, number, number];
  const t = Date.UTC(y, m - 1, d) + n * DAY;
  const dt = new Date(t);
  return `${pad(dt.getUTCFullYear(), 4)}-${pad(dt.getUTCMonth() + 1)}-${pad(dt.getUTCDate())}`;
}

function validYmd(y: number, m: number, d: number): boolean {
  if (m < 1 || m > 12 || d < 1) return false;
  return d <= new Date(Date.UTC(y, m, 0)).getUTCDate();
}

export interface Stamp {
  ms: number;
  dateOnly: boolean;
}

const MONTHS: Record<string, number> = {
  jan: 1,
  feb: 2,
  mar: 3,
  apr: 4,
  may: 5,
  jun: 6,
  jul: 7,
  aug: 8,
  sep: 9,
  oct: 10,
  nov: 11,
  dec: 12,
};
const ZONES: Record<string, number> = {
  UT: 0,
  UTC: 0,
  GMT: 0,
  Z: 0,
  EST: -300,
  EDT: -240,
  CST: -360,
  CDT: -300,
  MST: -420,
  MDT: -360,
  PST: -480,
  PDT: -420,
};

const ISO =
  /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2})(?:[.,]\d+)?)?)?\s*(Z|[+-]\d{2}(?::?\d{2})?)?$/i;
const RFC =
  /^(?:[A-Za-z]{3},?\s+)?(\d{1,2})\s+([A-Za-z]{3})[a-z]*\.?\s+(\d{2,4})\s+(\d{1,2}):(\d{2})(?::(\d{2}))?\s*([+-]\d{4}|[A-Za-z]{1,5})?\s*$/;
const DAY_MON_YEAR = /^(\d{1,2})\s+([A-Za-z]{3})\s+(\d{4})$/;

function offsetMinutes(token: string | undefined): number | null {
  if (!token) return null;
  if (/^z$/i.test(token)) return 0;
  const m = /^([+-])(\d{2}):?(\d{2})?$/.exec(token);
  if (m)
    return (m[1] === "-" ? -1 : 1) * (Number(m[2]) * 60 + Number(m[3] ?? 0));
  const named = ZONES[token.toUpperCase()];
  return named === undefined ? null : named;
}

function fromParts(
  y: number,
  mo: number,
  d: number,
  hh: number,
  mi: number,
  ss: number,
  off: number | null,
): number | null {
  if (!validYmd(y, mo, d) || hh > 23 || mi > 59 || ss > 59) return null;
  if (off === null) return brtWallToMs(y, mo, d, hh, mi, ss);
  return Date.UTC(y, mo - 1, d, hh, mi, ss) - off * 60_000;
}

/** triage.parse_published: ISO, RFC 822 e formatos só-dia; sem fuso = São Paulo. */
export function parsePublished(raw: string | null | undefined): Stamp | null {
  if (!raw || typeof raw !== "string") return null;
  const original = raw.trim();
  if (!original) return null;
  let ms: number | null = null;
  let midnight = false;
  const iso = ISO.exec(original);
  if (iso) {
    const [, y, mo, d, hh, mi, ss, tz] = iso;
    const off = offsetMinutes(tz);
    if (tz && off === null) return null;
    ms = fromParts(
      Number(y),
      Number(mo),
      Number(d),
      Number(hh ?? 0),
      Number(mi ?? 0),
      Number(ss ?? 0),
      off,
    );
    midnight =
      Number(hh ?? 0) === 0 && Number(mi ?? 0) === 0 && Number(ss ?? 0) === 0;
  } else {
    const rfc = RFC.exec(original);
    if (rfc) {
      const [, d, monName, yRaw, hh, mi, ss, zone] = rfc;
      const mo = MONTHS[monName!.toLowerCase()];
      let y = Number(yRaw);
      if (yRaw!.length === 2) y += y < 50 ? 2000 : 1900;
      const off = zone && zone !== "-0000" ? offsetMinutes(zone) : null;
      if (mo) {
        ms = fromParts(
          y,
          mo,
          Number(d),
          Number(hh),
          Number(mi),
          Number(ss ?? 0),
          off,
        );
        midnight =
          Number(hh) === 0 && Number(mi) === 0 && Number(ss ?? 0) === 0;
      }
    }
  }
  if (ms === null) {
    const head = original.slice(0, 10);
    const forms: Array<
      [RegExp, (m: RegExpExecArray) => [number, number, number]]
    > = [
      [
        /^(\d{4})-(\d{2})-(\d{2})$/,
        (m) => [Number(m[1]), Number(m[2]), Number(m[3])],
      ],
      [
        /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/,
        (m) => [Number(m[3]), Number(m[2]), Number(m[1])],
      ],
      [
        /^(\d{1,2})\.(\d{1,2})\.(\d{4})$/,
        (m) => [Number(m[3]), Number(m[2]), Number(m[1])],
      ],
      [
        /^(\d{4})\.(\d{1,2})\.(\d{1,2})$/,
        (m) => [Number(m[1]), Number(m[2]), Number(m[3])],
      ],
      [
        /^(\d{1,2})-(\d{1,2})-(\d{4})$/,
        (m) => [Number(m[3]), Number(m[2]), Number(m[1])],
      ],
    ];
    for (const [re, pick] of forms) {
      const m = re.exec(head);
      if (!m) continue;
      const [y, mo, d] = pick(m);
      if (!validYmd(y, mo, d)) continue;
      return { ms: brtWallToMs(y, mo, d), dateOnly: true };
    }
    // Só-dia 'D?D Mon YYYY' (mês inglês de 3 letras; ex. cartões da Okuma "24 Feb 2026"). Texto inteiro, sem hora.
    const dmy = DAY_MON_YEAR.exec(original);
    if (dmy) {
      const mo = MONTHS[dmy[2]!.toLowerCase()];
      const y = Number(dmy[3]),
        d = Number(dmy[1]);
      if (mo && validYmd(y, mo, d))
        return { ms: brtWallToMs(y, mo, d), dateOnly: true };
    }
    return null;
  }
  const dateOnly =
    /^\d{4}-\d{2}-\d{2}$/.test(original) ||
    (midnight && !/\d{1,2}:\d{2}/.test(original));
  return { ms, dateOnly };
}

/** article_date.parse_publication: dia solto e meia-noite UTC ficam no dia civil. */
export function parsePublication(raw: string | null | undefined): Stamp | null {
  const text = (raw ?? "").trim();
  if (!text || /^\d+$/.test(text)) return null;
  const utcMidnight =
    /^(\d{4})-(\d{2})-(\d{2})[T ]00:00:00(?:\.0+)?(?:Z|\+00:00)$/i.exec(text);
  const dayOnly = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  const m = utcMidnight ?? dayOnly;
  if (m) {
    const y = Number(m[1]),
      mo = Number(m[2]),
      d = Number(m[3]);
    return validYmd(y, mo, d)
      ? { ms: brtWallToMs(y, mo, d), dateOnly: true }
      : null;
  }
  const dmy = /^(\d{1,2})\/(\d{1,2})\/(20\d{2})$/.exec(text);
  if (dmy) {
    const d = Number(dmy[1]),
      mo = Number(dmy[2]),
      y = Number(dmy[3]);
    return validYmd(y, mo, d)
      ? { ms: brtWallToMs(y, mo, d), dateOnly: true }
      : null;
  }
  const iso = ISO.exec(text);
  if (!iso) return null;
  const [, y, mo, d, hh, mi, ss, tz] = iso;
  const off = offsetMinutes(tz);
  if (tz && off === null) return null;
  const ms = fromParts(
    Number(y),
    Number(mo),
    Number(d),
    Number(hh ?? 0),
    Number(mi ?? 0),
    Number(ss ?? 0),
    off,
  );
  return ms === null ? null : { ms, dateOnly: false };
}

const ISO_IN_TEXT =
  /\b(20\d{2})-(\d{2})-(\d{2})(?:[T\s]\d{1,2}:\d{2}(?::\d{2})?(?:[+-]\d{2}:?\d{2}|Z)?)?/;
const DMY_IN_TEXT = /\b(\d{1,2})[./-](\d{1,2})[./-](20\d{2})\b/;
const YMD_IN_TEXT = /\b(20\d{2})[./](\d{1,2})[./](\d{1,2})\b/;
const JA_IN_TEXT = /(20\d{2})\s*年\s*(\d{1,2})\s*月\s*(\d{1,2})\s*日/;
const URL_DATE_SLASH =
  /\/(20\d{2})\/(0[1-9]|1[0-2])\/(0[1-9]|[12]\d|3[01])(?:\/|$)/;
const URL_DATE_COMPACT =
  /(?<!\d)(20\d{2})(0[1-9]|1[0-2])(0[1-9]|[12]\d|3[01])(?!\d)/;

function ymd(y: string, m: string, d: string): Stamp | null {
  const Y = Number(y),
    M = Number(m),
    D = Number(d);
  return validYmd(Y, M, D)
    ? { ms: brtWallToMs(Y, M, D), dateOnly: true }
    : null;
}

/** triage.extract_date_from_blob (sem nomes de mês por extenso: lacuna declarada). */
export function extractDateFromBlob(
  raw: string | null | undefined,
): Stamp | null {
  if (!raw) return null;
  const direct = parsePublished(raw.trim());
  if (direct) return direct;
  const iso = ISO_IN_TEXT.exec(raw);
  if (iso) {
    const found = parsePublished(iso[0]);
    if (found) return found;
  }
  const ja = JA_IN_TEXT.exec(raw);
  if (ja) return ymd(ja[1]!, ja[2]!, ja[3]!);
  const ym = YMD_IN_TEXT.exec(raw);
  if (ym) return ymd(ym[1]!, ym[2]!, ym[3]!);
  const dm = DMY_IN_TEXT.exec(raw);
  if (dm) return ymd(dm[3]!, dm[2]!, dm[1]!);
  return null;
}

export function dateFromUrl(url: string): Stamp | null {
  if (!url) return null;
  const a = URL_DATE_SLASH.exec(url);
  if (a) return ymd(a[1]!, a[2]!, a[3]!);
  let path = "";
  try {
    path = new URL(url).pathname;
  } catch {
    path = "";
  }
  const b = URL_DATE_COMPACT.exec(path);
  if (b) return ymd(b[1]!, b[2]!, b[3]!);
  return null;
}

export interface Window {
  start: string;
  end: string;
  startMs: number;
  endMs: number;
  timezone: string;
  kind: "normal" | "tuesday";
  slack_hours: number;
  computed_at: string;
}

/**
 * triage.collection_window: terça cobre sábado 10h até terça 10h; nos outros dias now-24h até now.
 * Folga de 1,5 h nas duas pontas.
 */
export function collectionWindow(nowMs: number): Window {
  const p = brtParts(nowMs);
  let startMs: number, endMs: number;
  let kind: Window["kind"];
  if (p.weekday === 1) {
    const today = `${pad(p.y, 4)}-${pad(p.m)}-${pad(p.d)}`;
    const [sy, sm, sd] = addDays(today, -3).split("-").map(Number) as [
      number,
      number,
      number,
    ];
    startMs = brtWallToMs(sy, sm, sd, BATCH_HOUR);
    endMs = brtWallToMs(p.y, p.m, p.d, BATCH_HOUR);
    kind = "tuesday";
  } else {
    endMs = nowMs;
    startMs = nowMs - DAY;
    kind = "normal";
  }
  const slack = SLACK_HOURS * HOUR;
  startMs -= slack;
  endMs += slack;
  return {
    start: isoBrt(startMs),
    end: isoBrt(endMs),
    startMs,
    endMs,
    timezone: TIMEZONE,
    kind,
    slack_hours: SLACK_HOURS,
    computed_at: isoBrt(nowMs),
  };
}

/** in_window com strict_timestamps: comparação de instante inclusiva (só-dia = meia-noite BRT). */
export function inWindow(
  ms: number,
  w: Pick<Window, "startMs" | "endMs">,
): boolean {
  return w.startMs <= ms && ms <= w.endMs;
}
