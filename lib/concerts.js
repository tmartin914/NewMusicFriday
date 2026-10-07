import fs from 'node:fs';
import { config, CONCERTS_FILE } from './config.js';

const TM = 'https://app.ticketmaster.com/discovery/v2';
const RECHECK_UNMATCHED_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;

export const isConcertsConfigured = () => Boolean(config.ticketmasterKey);

// concerts.json: { attractions: { [spotifyArtistId]: { id, name, checkedAt } }, seen: { [eventId]: localDate } }
export function loadConcertState() {
  try {
    const s = JSON.parse(fs.readFileSync(CONCERTS_FILE, 'utf8'));
    return { attractions: s.attractions || {}, seen: s.seen || {} };
  } catch {
    return { attractions: {}, seen: {} };
  }
}

export function saveConcertState(state) {
  fs.writeFileSync(CONCERTS_FILE, `${JSON.stringify(state, null, 2)}\n`);
}

// ---------- Ticketmaster API (default quota: 5 req/s, 5000/day) ----------

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let lastCall = 0;

async function tm(resource, params) {
  const url = `${TM}/${resource}.json?${new URLSearchParams({ apikey: config.ticketmasterKey, ...params })}`;
  for (let attempt = 0; attempt < 5; attempt++) {
    const wait = lastCall + 300 - Date.now();
    if (wait > 0) await sleep(wait);
    lastCall = Date.now();
    const res = await fetch(url);
    if (res.status === 429) {
      await sleep(2000 * (attempt + 1));
      continue;
    }
    if (!res.ok) throw new Error(`Ticketmaster ${resource} failed (${res.status}): ${(await res.text()).slice(0, 200)}`);
    return res.json();
  }
  throw new Error(`Ticketmaster ${resource} rate-limited`);
}

// Ticketmaster wants a geohash rather than lat/long.
function geohash(lat, lon, precision = 9) {
  const chars = '0123456789bcdefghjkmnpqrstuvwxyz';
  const range = { lat: [-90, 90], lon: [-180, 180] };
  let hash = '';
  let bits = 0;
  let ch = 0;
  let useLon = true;
  while (hash.length < precision) {
    const [key, value] = useLon ? ['lon', lon] : ['lat', lat];
    const mid = (range[key][0] + range[key][1]) / 2;
    if (value >= mid) {
      ch = (ch << 1) | 1;
      range[key][0] = mid;
    } else {
      ch <<= 1;
      range[key][1] = mid;
    }
    useLon = !useLon;
    if (++bits === 5) {
      hash += chars[ch];
      bits = 0;
      ch = 0;
    }
  }
  return hash;
}

// ---------- Artist matching ----------

const normalize = (s) => s.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '');

// Prefer the attraction whose Spotify link points at this artist; otherwise an exact name match
// (short names like "IDK" could in theory hit a different act).
async function findAttraction(artist) {
  const data = await tm('attractions', { keyword: artist.name, classificationName: 'music', size: '20' });
  const candidates = data._embedded?.attractions || [];
  const bySpotify = candidates.find((a) =>
    (a.externalLinks?.spotify || []).some((l) => l.url?.includes(artist.id)),
  );
  if (bySpotify) return bySpotify;
  const byName = candidates.filter((a) => normalize(a.name) === normalize(artist.name));
  return byName.sort((a, b) => (b.upcomingEvents?._total || 0) - (a.upcomingEvents?._total || 0))[0] || null;
}

async function resolveAttraction(artist, state) {
  const cached = state.attractions[artist.id];
  if (cached?.id) return cached.id;
  if (cached && Date.now() - new Date(cached.checkedAt).getTime() < RECHECK_UNMATCHED_DAYS * DAY_MS) return null;
  const match = await findAttraction(artist);
  state.attractions[artist.id] = { id: match?.id || null, name: match?.name || null, checkedAt: new Date().toISOString() };
  return match?.id || null;
}

// ---------- Events ----------

function simplifyEvent(e, artist) {
  const venue = e._embedded?.venues?.[0] || {};
  const onsale = e.sales?.public?.startDateTime;
  return {
    id: e.id,
    name: e.name,
    url: e.url,
    artist,
    date: e.dates?.start?.localDate,
    time: e.dates?.start?.timeTBA || e.dates?.start?.noSpecificTime ? null : e.dates?.start?.localTime || null,
    venue: venue.name || 'TBA',
    venueId: venue.id || venue.name,
    city: [venue.city?.name, venue.state?.stateCode].filter(Boolean).join(', '),
    onsale: onsale && !e.sales?.public?.startTBD ? onsale : null,
  };
}

async function getUpcomingEvents(attractionId) {
  const data = await tm('events', {
    attractionId,
    geoPoint: geohash(config.concertCenter.lat, config.concertCenter.lon),
    radius: String(config.concertRadiusMiles),
    unit: 'miles',
    size: '50',
    sort: 'date,asc',
  });
  return (data._embedded?.events || []).filter(
    (e) => !['cancelled', 'canceled'].includes(e.dates?.status?.code) && !NOT_A_CONCERT.test(e.name),
  );
}

// Ticketmaster attaches themed DJ nights and tribute acts to the real artist
// (e.g. "Drake vs Bad Bunny Dance Night").
const NOT_A_CONCERT = /\b(tribute|vs\.?|versus|dance (night|party)|party|brunch|karaoke|candlelight|experience|night of|silent disco|emo night)\b/i;

// Returns shows not emailed before plus a function to record them as seen (call after the email is sent).
export async function findNewConcerts(artists, log = console.log) {
  const state = loadConcertState();
  const found = new Map();
  let matched = 0;
  for (const artist of artists) {
    try {
      const attractionId = await resolveAttraction(artist, state);
      if (!attractionId) continue;
      matched++;
      for (const e of await getUpcomingEvents(attractionId)) {
        if (!found.has(e.id)) found.set(e.id, simplifyEvent(e, artist));
      }
    } catch (err) {
      log(`Concerts for ${artist.name}: FAILED - ${err.message}`);
    }
  }

  // Ticketmaster often lists one show several times (VIP packages, resale); keep one per artist/venue/day.
  const unique = new Map();
  for (const e of found.values()) {
    const key = `${e.artist.id}|${e.venueId}|${e.date}`;
    if (!unique.has(key)) unique.set(key, e);
  }
  const fresh = [...unique.values()]
    .filter((e) => !state.seen[e.id])
    .sort((a, b) => `${a.date}${a.time}`.localeCompare(`${b.date}${b.time}`));
  log(`Concerts: ${matched}/${artists.length} artists on Ticketmaster, ${unique.size} upcoming near ${config.concertCenter.name}, ${fresh.length} new`);

  const markSeen = () => {
    const today = new Date().toISOString().slice(0, 10);
    for (const e of found.values()) state.seen[e.id] = e.date;
    for (const [id, date] of Object.entries(state.seen)) if (date && date < today) delete state.seen[id];
    saveConcertState(state);
  };
  return { concerts: fresh, markSeen };
}
