// @ts-check
// One-call aggregator for the "Near you" panel: classifies whether a place is in City of Los Angeles, unincorporated
// LA County, another LA County city, or elsewhere; queries only the applicable official keyless providers in parallel
// with a per-provider time limit; and returns plain, dated, radius-scoped facts plus explicit `unavailable` entries.
// Nothing is estimated or averaged; any provider that fails or does not cover the place goes into `unavailable`, never 0.

import { laCountyStr, extractZip } from './providers/la-county-str.js';
import { laCitySolarPermits } from './providers/la-city-solar-permits.js';
import { laCountySolarPermits } from './providers/la-county-solar-permits.js';
import { laCityMeteredParking } from './providers/la-city-metered-parking.js';
import { laCityParkingLots } from './providers/la-city-parking-lots.js';
import { laCountyParkingLots } from './providers/la-county-parking-lots.js';
import { laCityParkingBusinesses } from './providers/la-city-parking-businesses.js';
import { caltransParkAndRide } from './providers/caltrans-park-and-ride.js';
import { isoNow, text } from './providers/util.js';

const DEFAULT_TIMEOUT_MS = 6000;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

// Rough Los Angeles County bounding box (excluding offshore islands check except Catalina/San Clemente included in lat >= 32.75).
const LA_COUNTY_BBOX = { minLat: 32.75, maxLat: 34.85, minLng: -118.96, maxLng: -117.64 };

const LA_CITY_NAMES = new Set([
  'los angeles', 'city of los angeles', 'la',
  // Common LA City neighborhoods/communities often returned in `city` by geocoders or typed by owners
  'arleta', 'atwater village', 'bel air', 'boyle heights', 'brentwood', 'canoga park', 'century city',
  'chatsworth', 'eagle rock', 'echo park', 'encino', 'glassell park', 'granada hills', 'harbor city',
  'highland park', 'hollywood', 'koreatown', 'lake balboa', 'los feliz', 'mar vista', 'mission hills',
  'north hills', 'north hollywood', 'northridge', 'pacific palisades', 'pacoima', 'palms', 'panorama city',
  'playa del rey', 'playa vista', 'porter ranch', 'reseda', 'san pedro', 'shadow hills', 'sherman oaks',
  'silver lake', 'studio city', 'sun valley', 'sunland', 'sylmar', 'tarzana', 'toluca lake', 'tujunga',
  'valley village', 'van nuys', 'venice', 'watts', 'west hills', 'westchester', 'westwood', 'wilmington',
  'winnetka', 'woodland hills',
]);

const UNINCORPORATED_NAMES = new Set([
  'unincorporated', 'unincorporated la county', 'unincorporated los angeles county',
  'acton', 'agua dulce', 'alondra park', 'altadena', 'athens', 'avocado heights', 'bassett', 'castaic',
  'charter oak', 'citrus', 'del aire', 'east la', 'east los angeles', 'el camino village', 'florence',
  'florence-graham', 'hacienda heights', 'kinneloa mesa', 'la crescenta', 'la crescenta-montrose',
  'ladera heights', 'lake los angeles', 'lennox', 'littlerock', 'los nietos', 'marina del rey',
  'montrose', 'pearblossom', 'rowland heights', 'san pasqual', 'south san gabriel', 'stevenson ranch',
  'topanga', 'valinda', 'val verde', 'view park', 'view park-windsor hills', 'vincent', 'walnut park',
  'west whittier', 'west whittier-los nietos', 'westmont', 'willowbrook',
]);

const DEFAULT_PROVIDERS = Object.freeze({
  'la-county-str': laCountyStr,
  'la-city-solar-permits': laCitySolarPermits,
  'la-county-solar-permits': laCountySolarPermits,
  'la-city-metered-parking': laCityMeteredParking,
  'la-city-parking-lots': laCityParkingLots,
  'la-county-parking-lots': laCountyParkingLots,
  'la-city-parking-businesses': laCityParkingBusinesses,
  'caltrans-park-and-ride': caltransParkAndRide,
});

const DEFAULT_RADII = Object.freeze({
  solar: 250,
  metered: 250,
  cityLots: 1000,
  surfaceLots: 500,
  parkingBusinesses: 500,
  parkAndRide: 5000,
});

/** @param {any} n */
const fmt = (n) => Number(n).toLocaleString('en-US');
/** @param {number} n @param {string} one @param {string} many */
const noun = (n, one, many) => (n === 1 ? one : many);

/** Format ISO time as "Nov 2026" in UTC. @param {string} iso */
export function formatMonthYear(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso ?? '');
  return `${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
}

/** @param {any} addr */
function parseAddressHints(addr) {
  const s = text(addr);
  if (!s) return { city: null, state: null };
  const parts = s.split(',').map((p) => p.trim()).filter(Boolean);
  let state = null;
  let city = null;
  if (parts.length >= 2) {
    const tail = parts[parts.length - 1];
    const stMatch = /^([A-Za-z]{2})(?:\s+\d{5}(?:-\d{4})?)?$/.exec(tail);
    if (stMatch) state = stMatch[1].toUpperCase();
    const candidateCity = stMatch ? (parts.length >= 3 ? parts[parts.length - 2] : null) : tail;
    if (candidateCity && !/^\d/.test(candidateCity)) city = candidateCity;
  }
  return { city, state };
}

/**
 * Classify place into: 'city_of_la' | 'unincorporated' | 'other_la_city' | 'unknown_la_jurisdiction' | 'ca_other' | 'outside_ca'
 * @param {{lat?:number, lng?:number, address?:string, city?:string, state?:string, county?:string, countyFips?:string, unincorporated?:boolean}} place
 */
export function classifyPlace(place) {
  const hints = parseAddressHints(place?.address);
  const cityRaw = text(place?.city) ?? hints.city;
  const cityNorm = cityRaw ? cityRaw.toLowerCase().replace(/\./g, '').replace(/\s+/g, ' ').trim() : '';
  const state = (text(place?.state) ?? hints.state)?.toUpperCase() ?? null;
  const fips = text(place?.countyFips);
  const county = text(place?.county)?.toLowerCase().replace(/\s+county$/, '').trim() ?? null;

  if (state && state !== 'CA') return { zone: 'outside_ca', city: cityRaw, state };
  if (fips && fips !== '06037') return { zone: fips.startsWith('06') ? 'ca_other' : 'outside_ca', city: cityRaw, state };
  if (county && county !== 'los angeles') return { zone: 'ca_other', city: cityRaw, state };

  if (Number.isFinite(place?.lat) && Number.isFinite(place?.lng)) {
    const { lat, lng } = /** @type {{lat:number, lng:number}} */ (place);
    if (lat < LA_COUNTY_BBOX.minLat || lat > LA_COUNTY_BBOX.maxLat || lng < LA_COUNTY_BBOX.minLng || lng > LA_COUNTY_BBOX.maxLng) {
      return { zone: state === 'CA' || fips?.startsWith('06') ? 'ca_other' : 'outside_ca', city: cityRaw, state };
    }
  }

  if (place?.unincorporated === true || (cityNorm && UNINCORPORATED_NAMES.has(cityNorm)) || /^unincorporated\b/.test(cityNorm)) {
    return { zone: 'unincorporated', city: cityRaw, state };
  }
  if (cityNorm && LA_CITY_NAMES.has(cityNorm)) {
    return { zone: 'city_of_la', city: cityRaw, state };
  }
  if (cityNorm) {
    return { zone: 'other_la_city', city: cityRaw, state };
  }
  return { zone: 'unknown_la_jurisdiction', city: null, state };
}

/** @param {any} registry @param {string} id */
function getProvider(registry, id) {
  if (!registry) return /** @type {Record<string, any>} */ (DEFAULT_PROVIDERS)[id] ?? null;
  if (typeof registry.get === 'function') return registry.get(id) ?? null;
  if (registry instanceof Map) return registry.get(id) ?? null;
  return registry[id] ?? null;
}

/** Run one provider with a hard time limit; never throws. @param {any} provider @param {any} query @param {any} deps @param {number} timeoutMs */
async function runWithLimit(provider, query, deps, timeoutMs) {
  let timer;
  try {
    return await Promise.race([
      Promise.resolve().then(() => provider.lookup(query, { ...deps, timeoutMs })),
      new Promise((resolve) => {
        timer = setTimeout(() => resolve({ ok: false, code: 'timeout', reason: `timeout after ${timeoutMs} ms` }), timeoutMs);
      }),
    ]);
  } catch (err) {
    return { ok: false, code: 'network', reason: err instanceof Error ? err.message : String(err) };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/**
 * Fetch counted official neighborhood facts for a place in parallel.
 * @param {{lat?:number, lng?:number, address?:string, apn?:string, city?:string, zip?:string, state?:string, county?:string, countyFips?:string, unincorporated?:boolean}} place
 * @param {{fetch:any, now:string, registry?:any, timeoutMs?:number, radii?:Partial<typeof DEFAULT_RADII>}} deps
 * @returns {Promise<{facts:Array<{key:string, sentence:string, count:number, radiusM:number|null, asOf:string, source:string, sourceUrl:string}>, unavailable:Array<{key:string, reason:string}>}>}
 */
export async function nearYou(place, deps) {
  const p = place ?? {};
  const at = isoNow(deps?.now);
  const timeoutMs = Number.isFinite(deps?.timeoutMs) && /** @type {number} */ (deps.timeoutMs) > 0 ? /** @type {number} */ (deps.timeoutMs) : DEFAULT_TIMEOUT_MS;
  const radii = { ...DEFAULT_RADII, ...(deps?.radii ?? {}) };
  const hasCoords = Number.isFinite(p.lat) && Number.isFinite(p.lng);
  const zip = extractZip(p);
  const { zone, city } = classifyPlace(p);

  /** @type {Array<{key:string, sentence:string, count:number, radiusM:number|null, asOf:string, source:string, sourceUrl:string}>} */
  const facts = [];
  /** @type {Array<{key:string, reason:string}>} */
  const unavailable = [];
  /** @type {Array<Promise<void>>} */
  const jobs = [];

  const inLaCounty = zone === 'city_of_la' || zone === 'unincorporated' || zone === 'other_la_city' || zone === 'unknown_la_jurisdiction';
  const inCa = inLaCounty || zone === 'ca_other';
  const outsideReason = zone === 'outside_ca'
    ? 'outside California / Los Angeles County'
    : zone === 'ca_other'
      ? 'outside Los Angeles County'
      : city
        ? `outside coverage area (${city})`
        : 'jurisdiction could not be determined (City of LA vs unincorporated LA County)';

  /** @param {string} key @param {string} providerId @param {any} query @param {(res:any)=>({sentence:string, count:number, radiusM:number|null, asOf:string, source:string, sourceUrl:string}|{unavailableReason:string})} format */
  function ask(key, providerId, query, format) {
    const provider = getProvider(deps?.registry, providerId);
    if (!provider || typeof provider.lookup !== 'function') {
      unavailable.push({ key, reason: `provider ${providerId} is not available` });
      return;
    }
    jobs.push((async () => {
      const res = await runWithLimit(provider, query, { fetch: deps?.fetch, now: at }, timeoutMs);
      if (!res || !res.ok) {
        unavailable.push({ key, reason: res?.reason ?? 'provider failed' });
        return;
      }
      const out = format(res);
      if ('unavailableReason' in out) unavailable.push({ key, reason: out.unavailableReason });
      else facts.push({ key, ...out });
    })());
  }

  // 1a. Registered short-term rentals
  if (zone === 'unincorporated') {
    if (zip) {
      ask('registered_str', 'la-county-str', { zip, address: p.address }, (res) => {
        const active = res.fields?.registered_str_zip_active;
        const total = res.fields?.registered_str_zip_total;
        const chosen = active && active.tag !== 'unavailable' ? active : total;
        if (!chosen || chosen.tag === 'unavailable' || typeof chosen.value !== 'number') {
          return { unavailableReason: chosen?.note ?? 'short-term rental count unavailable' };
        }
        const n = chosen.value;
        const asOf = chosen.retrievedAt ?? at;
        const label = active && active.tag !== 'unavailable'
          ? `${fmt(n)} active registered short-term ${noun(n, 'rental', 'rentals')} in ZIP ${res.zip ?? zip}`
          : `${fmt(n)} registered short-term rental ${noun(n, 'certificate', 'certificates')} in ZIP ${res.zip ?? zip}`;
        return {
          sentence: `${label} (unincorporated LA County, ${formatMonthYear(asOf)})`,
          count: n,
          radiusM: null,
          asOf,
          source: chosen.source,
          sourceUrl: chosen.sourceUrl ?? '',
        };
      });
    } else {
      unavailable.push({ key: 'registered_str', reason: '5-digit ZIP code required for unincorporated LA County STR table (no coordinates in dataset)' });
    }
  } else if (zone === 'city_of_la') {
    unavailable.push({ key: 'registered_str', reason: 'City of Los Angeles Home-Sharing portal has no public open API; TTC dataset covers unincorporated LA County only' });
  } else {
    unavailable.push({ key: 'registered_str', reason: inLaCounty ? `no official open STR dataset (${outsideReason})` : outsideReason });
  }

  // 1b. Solar permits
  if (zone === 'city_of_la') {
    const query = p.apn ? { apn: p.apn } : p.address ? { address: p.address } : hasCoords ? { lat: p.lat, lng: p.lng, radiusM: radii.solar } : null;
    if (query) {
      ask('solar_permits', 'la-city-solar-permits', query, (res) => {
        const f = res.fields?.solar_permits_count;
        if (!f || f.tag === 'unavailable' || typeof f.value !== 'number') {
          return { unavailableReason: f?.note ?? 'solar permit count unavailable' };
        }
        const n = f.value;
        const rM = typeof f.radiusM === 'number' ? f.radiusM : (res.radiusM ?? null);
        const asOf = f.retrievedAt ?? at;
        const scope = rM !== null ? `within ${fmt(rM)} m` : res.mode === 'apn' ? 'at this parcel' : 'at this address';
        return {
          sentence: `${fmt(n)} solar ${noun(n, 'permit', 'permits')} issued since 2020 ${scope} (City of Los Angeles, ${formatMonthYear(asOf)})`,
          count: n,
          radiusM: rM,
          asOf,
          source: f.source,
          sourceUrl: f.sourceUrl,
        };
      });
    } else {
      unavailable.push({ key: 'solar_permits', reason: 'APN, address, or coordinates required for City of LA solar permits' });
    }
  } else if (zone === 'unincorporated') {
    const query = p.apn ? { apn: p.apn } : hasCoords ? { lat: p.lat, lng: p.lng, radiusM: radii.solar } : null;
    if (query) {
      ask('solar_permits', 'la-county-solar-permits', query, (res) => {
        const active = res.fields?.solar_permits_active_count;
        const total = res.fields?.solar_permits_count;
        const f = active && active.tag !== 'unavailable' ? active : total;
        if (!f || f.tag === 'unavailable' || typeof f.value !== 'number') {
          return { unavailableReason: f?.note ?? 'solar permit count unavailable' };
        }
        const n = f.value;
        const rM = typeof f.radiusM === 'number' ? f.radiusM : (res.radiusM ?? null);
        const asOf = f.retrievedAt ?? at;
        const scope = rM !== null ? `within ${fmt(rM)} m` : 'at this parcel';
        return {
          sentence: `${fmt(n)} solar ${noun(n, 'permit', 'permits')} on record ${scope} (unincorporated LA County, ${formatMonthYear(asOf)})`,
          count: n,
          radiusM: rM,
          asOf,
          source: f.source,
          sourceUrl: f.sourceUrl,
        };
      });
    } else {
      unavailable.push({ key: 'solar_permits', reason: 'APN or coordinates required for unincorporated LA County solar permits' });
    }
  } else {
    unavailable.push({ key: 'solar_permits', reason: inLaCounty ? `no official open solar permit API (${outsideReason})` : outsideReason });
  }

  // 1c. Parking supply — City of LA only datasets
  if (zone === 'city_of_la') {
    if (hasCoords) {
      ask('metered_parking_spaces', 'la-city-metered-parking', { lat: p.lat, lng: p.lng, radiusM: radii.metered }, (res) => {
        const f = res.fields?.metered_parking_spaces;
        if (!f || f.tag === 'unavailable' || typeof f.value !== 'number') return { unavailableReason: f?.note ?? 'metered parking unavailable' };
        const n = f.value;
        const rM = f.radiusM ?? res.radiusM ?? radii.metered;
        const asOf = f.retrievedAt ?? at;
        return {
          sentence: `${fmt(n)} metered street parking ${noun(n, 'space', 'spaces')} within ${fmt(rM)} m (City of Los Angeles, ${formatMonthYear(asOf)})`,
          count: n,
          radiusM: rM,
          asOf,
          source: f.source,
          sourceUrl: f.sourceUrl,
        };
      });

      ask('city_parking_lots', 'la-city-parking-lots', { lat: p.lat, lng: p.lng, radiusM: radii.cityLots }, (res) => {
        const lotF = res.fields?.city_parking_lot_count;
        const spF = res.fields?.city_parking_spaces;
        if (!lotF || lotF.tag === 'unavailable' || typeof lotF.value !== 'number') return { unavailableReason: lotF?.note ?? 'City-owned lots unavailable' };
        const n = lotF.value;
        const rM = lotF.radiusM ?? res.radiusM ?? radii.cityLots;
        const asOf = lotF.retrievedAt ?? at;
        const spPart = spF && spF.tag !== 'unavailable' && typeof spF.value === 'number'
          ? ` (${fmt(spF.value)} ${noun(spF.value, 'space', 'spaces')})`
          : '';
        return {
          sentence: `${fmt(n)} City-owned parking ${noun(n, 'lot', 'lots')}${spPart} within ${fmt(rM)} m (City of Los Angeles, ${formatMonthYear(asOf)})`,
          count: n,
          radiusM: rM,
          asOf,
          source: lotF.source,
          sourceUrl: lotF.sourceUrl,
        };
      });

      ask('commercial_parking_businesses', 'la-city-parking-businesses', { lat: p.lat, lng: p.lng, radiusM: radii.parkingBusinesses }, (res) => {
        const f = res.fields?.commercial_parking_business_count;
        if (!f || f.tag === 'unavailable' || typeof f.value !== 'number') return { unavailableReason: f?.note ?? 'commercial parking business count unavailable' };
        const n = f.value;
        const rM = f.radiusM ?? res.radiusM ?? radii.parkingBusinesses;
        const asOf = f.retrievedAt ?? at;
        return {
          sentence: `${fmt(n)} registered commercial parking ${noun(n, 'business', 'businesses')} within ${fmt(rM)} m (City of Los Angeles, ${formatMonthYear(asOf)})`,
          count: n,
          radiusM: rM,
          asOf,
          source: f.source,
          sourceUrl: f.sourceUrl,
        };
      });
    } else {
      for (const key of ['metered_parking_spaces', 'city_parking_lots', 'commercial_parking_businesses']) {
        unavailable.push({ key, reason: 'coordinates (lat, lng) required for radius lookup' });
      }
    }
  } else {
    const why = inLaCounty ? `City of Los Angeles only (${city ?? zone})` : outsideReason;
    for (const key of ['metered_parking_spaces', 'city_parking_lots', 'commercial_parking_businesses']) {
      unavailable.push({ key, reason: why });
    }
  }

  // 1c. Parking supply — Countywide LA County (2014 LARIAC surface lots)
  if (inLaCounty) {
    if (hasCoords) {
      ask('surface_parking_lots', 'la-county-parking-lots', { lat: p.lat, lng: p.lng, radiusM: radii.surfaceLots }, (res) => {
        const cntF = res.fields?.surface_parking_polygon_count;
        const areaF = res.fields?.surface_parking_area_sqft;
        if (!cntF || cntF.tag === 'unavailable' || typeof cntF.value !== 'number') return { unavailableReason: cntF?.note ?? 'surface parking lot count unavailable' };
        const n = cntF.value;
        const rM = cntF.radiusM ?? res.radiusM ?? radii.surfaceLots;
        const asOf = cntF.retrievedAt ?? at;
        const areaPart = areaF && areaF.tag !== 'unavailable' && typeof areaF.value === 'number'
          ? `${fmt(areaF.value)} sq ft, `
          : '';
        return {
          sentence: `${fmt(n)} surface parking lot ${noun(n, 'parcel', 'parcels')} (${areaPart}2014 survey) within ${fmt(rM)} m (Los Angeles County, ${formatMonthYear(asOf)})`,
          count: n,
          radiusM: rM,
          asOf,
          source: cntF.source,
          sourceUrl: cntF.sourceUrl,
        };
      });
    } else {
      unavailable.push({ key: 'surface_parking_lots', reason: 'coordinates (lat, lng) required for radius lookup' });
    }
  } else {
    unavailable.push({ key: 'surface_parking_lots', reason: outsideReason });
  }

  // 1c. Parking supply — Statewide California (Caltrans Park & Ride)
  if (inCa) {
    if (hasCoords) {
      ask('park_and_ride_lots', 'caltrans-park-and-ride', { lat: p.lat, lng: p.lng, radiusM: radii.parkAndRide }, (res) => {
        const lotF = res.fields?.park_and_ride_lot_count;
        const spF = res.fields?.park_and_ride_spaces;
        if (!lotF || lotF.tag === 'unavailable' || typeof lotF.value !== 'number') return { unavailableReason: lotF?.note ?? 'Park & Ride count unavailable' };
        const n = lotF.value;
        const rM = lotF.radiusM ?? res.radiusM ?? radii.parkAndRide;
        const asOf = lotF.retrievedAt ?? at;
        const spPart = spF && spF.tag !== 'unavailable' && typeof spF.value === 'number'
          ? ` (${fmt(spF.value)} ${noun(spF.value, 'space', 'spaces')})`
          : '';
        return {
          sentence: `${fmt(n)} Caltrans Park & Ride ${noun(n, 'lot', 'lots')}${spPart} within ${fmt(rM)} m (California, ${formatMonthYear(asOf)})`,
          count: n,
          radiusM: rM,
          asOf,
          source: lotF.source,
          sourceUrl: lotF.sourceUrl,
        };
      });
    } else {
      unavailable.push({ key: 'park_and_ride_lots', reason: 'coordinates (lat, lng) required for radius lookup' });
    }
  } else {
    unavailable.push({ key: 'park_and_ride_lots', reason: outsideReason });
  }

  // 1c. Storage & event-space supply — no official open dataset exists
  unavailable.push({ key: 'storage_supply', reason: 'no official open dataset for self-storage unit or capacity supply' });
  unavailable.push({ key: 'event_space_supply', reason: 'no official open dataset for rentable event-space supply' });

  await Promise.all(jobs);

  // Deterministic output order regardless of provider response timings
  const FACT_ORDER = ['registered_str', 'solar_permits', 'metered_parking_spaces', 'city_parking_lots', 'surface_parking_lots', 'commercial_parking_businesses', 'park_and_ride_lots', 'storage_supply', 'event_space_supply'];
  const rank = (/** @type {string} */ k) => { const i = FACT_ORDER.indexOf(k); return i === -1 ? 99 : i; };
  facts.sort((a, b) => rank(a.key) - rank(b.key));
  unavailable.sort((a, b) => rank(a.key) - rank(b.key));

  return { facts, unavailable };
}
