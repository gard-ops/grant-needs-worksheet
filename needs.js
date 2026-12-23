// Census estimates inside straight-line circles around one U.S. address.
// No libraries. The calculation is described on the page and in README.md.
'use strict';

const RAD = Math.PI / 180;
const MILE = 1609.344;
const TIGER = 'https://tigerweb.geo.census.gov/arcgis/rest/services/TIGERweb/Tracts_Blocks/MapServer/1/query';
const GEOCODER = 'https://geocoding.geo.census.gov/geocoder/locations/onelineaddress';
const PAGE_SIZE = 500;

// ---------- geometry ----------

// Vincenty's direct formula on WGS84: the point `dist` metres from (lon, lat) at `bearing` degrees.
function destination(lon, lat, bearing, dist) {
  const a = 6378137, f = 1 / 298.257223563, b = a * (1 - f);
  const a1 = bearing * RAD, sa = Math.sin(a1), ca = Math.cos(a1);
  const tu = (1 - f) * Math.tan(lat * RAD), cu = 1 / Math.sqrt(1 + tu * tu), su = tu * cu;
  const s1 = Math.atan2(tu, ca), sinA = cu * sa, cos2A = 1 - sinA * sinA;
  const u2 = cos2A * (a * a - b * b) / (b * b);
  const A = 1 + u2 / 16384 * (4096 + u2 * (-768 + u2 * (320 - 175 * u2)));
  const B = u2 / 1024 * (256 + u2 * (-128 + u2 * (74 - 47 * u2)));
  let s = dist / (b * A), prev, c2, ss, cs;
  do {
    c2 = Math.cos(2 * s1 + s); ss = Math.sin(s); cs = Math.cos(s);
    const d = B * ss * (c2 + B / 4 * (cs * (-1 + 2 * c2 * c2) - B / 6 * c2 * (-3 + 4 * ss * ss) * (-3 + 4 * c2 * c2)));
    prev = s; s = dist / (b * A) + d;
  } while (Math.abs(s - prev) > 1e-12);
  c2 = Math.cos(2 * s1 + s); ss = Math.sin(s); cs = Math.cos(s);
  const t = su * ss - cu * cs * ca;
  const lat2 = Math.atan2(su * cs + cu * ss * ca, (1 - f) * Math.sqrt(sinA * sinA + t * t));
  const l = Math.atan2(ss * sa, cu * cs - su * ss * ca);
  const C = f / 16 * cos2A * (4 + f * (4 - 3 * cos2A));
  const L = l - (1 - C) * f * sinA * (s + C * ss * (c2 + C * cs * (-1 + 2 * c2 * c2)));
  return [lon + L / RAD, lat2 / RAD];
}

function circle(lon, lat, miles) {
  return Array.from({ length: 360 }, (_, i) => destination(lon, lat, i, miles * MILE));
}

// Albers equal-area conic, EPSG:5070 parameters. Areas are true everywhere, so shares of area are too.
const albers = (() => {
  const a = 6378137, f = 1 / 298.257222101, e2 = 2 * f - f * f, e = Math.sqrt(e2);
  const q = p => { const s = Math.sin(p); return (1 - e2) * (s / (1 - e2 * s * s) - Math.log((1 - e * s) / (1 + e * s)) / (2 * e)); };
  const m = p => Math.cos(p) / Math.sqrt(1 - e2 * Math.sin(p) ** 2);
  const p1 = 29.5 * RAD, p2 = 45.5 * RAD;
  const n = (m(p1) ** 2 - m(p2) ** 2) / (q(p2) - q(p1)), C = m(p1) ** 2 + n * q(p1);
  const rho = p => a * Math.sqrt(C - n * q(p)) / n, r0 = rho(23 * RAD);
  return ([lon, lat]) => {
    const r = rho(lat * RAD), t = n * (lon + 96) * RAD;
    return [r * Math.sin(t), r0 - r * Math.cos(t)];
  };
})();

function ringArea(r) { // signed
  let s = 0;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) s += r[j][0] * r[i][1] - r[i][0] * r[j][1];
  return s / 2;
}

// Part of a ring inside a convex clockwise polygon (Sutherland-Hodgman). Where a concave ring
// leaves and re-enters, the connecting edges run along the boundary twice and add no area.
function clipRing(ring, convex) {
  let out = ring;
  for (let i = 0; i < convex.length && out.length; i++) {
    const [ax, ay] = convex[i], [bx, by] = convex[(i + 1) % convex.length];
    const side = p => (bx - ax) * (p[1] - ay) - (by - ay) * (p[0] - ax); // <= 0 is inside
    const input = out;
    out = [];
    let p = input[input.length - 1], sp = side(p);
    for (const q of input) {
      const sq = side(q);
      if ((sp <= 0) !== (sq <= 0)) {
        const t = sp / (sp - sq);
        out.push([p[0] + t * (q[0] - p[0]), p[1] + t * (q[1] - p[1])]);
      }
      if (sq <= 0) out.push(q);
      p = q; sp = sq;
    }
  }
  return out;
}

const polygons = g => g.type === 'Polygon' ? [g.coordinates] : g.type === 'MultiPolygon' ? g.coordinates : [];

// Project a block group once, relative to the site, so several circles can reuse it.
function projectShape(geometry, origin) {
  const move = c => { const p = albers(c); return [p[0] - origin[0], p[1] - origin[1]]; };
  const parts = polygons(geometry).map(rings => rings.map(r => r.map(move)));
  let far = 0, area = 0;
  for (const rings of parts) rings.forEach((r, i) => {
    area += (i ? -1 : 1) * Math.abs(ringArea(r));
    for (const p of r) far = Math.max(far, Math.hypot(p[0], p[1]));
  });
  return { parts, far, area };
}

function shareInside(shape, convex, reach) {
  if (shape.far < reach) return 1;
  let inside = 0;
  for (const rings of shape.parts) rings.forEach((r, i) => {
    inside += (i ? -1 : 1) * Math.abs(ringArea(clipRing(r, convex)));
  });
  return inside / shape.area;
}

function contains(geometry, x, y) {
  return polygons(geometry).some(rings => {
    let odd = false;
    for (const r of rings) for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
      const [xi, yi] = r[i], [xj, yj] = r[j];
      if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) odd = !odd;
    }
    return odd;
  });
}

// ---------- statistics ----------

// `rows` are [row, weight]; a row is [estimate, squared margin] per column group.
function total(rows, group) {
  let e = 0, m2 = 0;
  for (const [r, w] of rows) { e += r[2 * group] * w; m2 += r[2 * group + 1] * w * w; }
  return [e, Math.sqrt(m2)];
}

// Census Bureau approximation for a proportion, with its fallback when the radicand is negative.
function proportion([n, nm], [d, dm]) {
  if (!(d > 0)) return [null, null];
  const p = n / d, cut = p * p * dm * dm;
  let inner = nm * nm - cut;
  if (inner < 0) inner = nm * nm + cut;
  return [p, Math.sqrt(inner) / d];
}

function measure(indicator, rows) {
  const n = total(rows, indicator.num);
  if (indicator.den === null) return { value: n[0], moe: n[1] };
  const [value, moe] = proportion(n, total(rows, indicator.den));
  return { value, moe, count: n[0] };
}

// ---------- Census services ----------

class Told extends Error {} // a message written for the person using the page

async function getJSON(url, trouble) {
  for (let attempt = 0; ; attempt++) {
    try {
      const r = await fetch(url, { signal: AbortSignal.timeout(60000) });
      if (!r.ok) throw new Error(r.status);
      const d = await r.json();
      if (d.error) throw new Error(d.error.message);
      return d;
    } catch (e) {
      if (attempt) throw new Told(trouble);
      await new Promise(ok => setTimeout(ok, 1500));
    }
  }
}

// The geocoder sends no cross-origin header, so its answer arrives as a script (its documented JSONP format).
function geocode(address) {
  return new Promise((ok, fail) => {
    const name = 'geocoded' + Date.now(), tag = document.createElement('script');
    const end = (f, v) => { clearTimeout(timer); tag.remove(); window[name] = () => {}; f(v); };
    const down = () => end(fail, new Told('The Census address finder didn’t answer. Try again in a minute, or enter coordinates below.'));
    const timer = setTimeout(down, 30000);
    window[name] = d => end(ok, d?.result?.addressMatches ?? []);
    tag.onerror = down;
    tag.src = `${GEOCODER}?${new URLSearchParams({ address, benchmark: 'Public_AR_Current', format: 'jsonp', callback: name })}`;
    document.head.append(tag);
  });
}

async function blockGroups(ring, progress) {
  const xs = ring.map(p => p[0]), ys = ring.map(p => p[1]);
  const base = {
    geometry: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)].join(),
    geometryType: 'esriGeometryEnvelope', inSR: 4326, spatialRel: 'esriSpatialRelIntersects',
  };
  const trouble = 'The Census map service didn’t answer. Try again in a minute.';
  const ask = more => getJSON(`${TIGER}?${new URLSearchParams({ ...base, ...more })}`, trouble);
  const { count } = await ask({ returnCountOnly: true, f: 'json' });
  if (!count) throw new Told('There are no Census block groups there. Check that the location is in the U.S. or Puerto Rico.');
  const offsets = Array.from({ length: Math.ceil(count / PAGE_SIZE) }, (_, i) => i * PAGE_SIZE);
  const found = new Map();
  const worker = async () => {
    while (offsets.length) {
      const page = await ask({
        outSR: 4326, outFields: 'GEOID,AREALAND', returnGeometry: true, geometryPrecision: 6, f: 'geojson',
        orderByFields: 'GEOID', resultOffset: offsets.shift(), resultRecordCount: PAGE_SIZE,
      });
      for (const f of page.features) found.set(f.properties.GEOID, f);
      progress(found.size, count);
    }
  };
  await Promise.all([worker(), worker(), worker()]);
  if (found.size !== count) throw new Told(trouble); // never total a partial map
  return found;
}

const dataTrouble = 'The survey figures didn’t load. Check your connection and try again.';

async function needs(lon, lat, miles, progress = () => {}) {
  const radii = [...new Set(miles)].sort((a, b) => a - b);
  const rings = radii.map(m => circle(lon, lat, m));
  const [indicators, bgs] = await Promise.all([
    getJSON('data/indicators.json', dataTrouble), blockGroups(rings.at(-1), progress)]);
  const home = [...bgs.values()].find(f => contains(f.geometry, lon, lat))?.properties.GEOID;
  if (!home) throw new Told('That point isn’t inside a Census block group. Check that it’s on land in the U.S. or Puerto Rico.');

  const origin = albers([lon, lat]);
  const convex = rings.map(r => r.map(c => { const p = albers(c); return [p[0] - origin[0], p[1] - origin[1]]; }));
  const reach = convex.map(c => Math.min(...c.map((p, i) => {
    const q = c[(i + 1) % c.length];
    return Math.abs(p[0] * q[1] - q[0] * p[1]) / Math.hypot(q[0] - p[0], q[1] - p[1]);
  })));
  const weights = radii.map(() => []);
  for (const [id, f] of bgs) {
    const shape = projectShape(f.geometry, origin);
    if (!shape.area) continue;
    radii.forEach((_, i) => {
      const w = shareInside(shape, convex[i], reach[i]);
      if (w > 0.001) weights[i].push([id, w]);
    });
  }

  const fips = [...new Set([home.slice(0, 5), ...weights.flat().map(([id]) => id.slice(0, 5))])];
  const files = Object.fromEntries(await Promise.all(fips.map(async c => [c, await getJSON(`data/${c}.json`, dataTrouble)])));
  const row = id => files[id.slice(0, 5)].bg[id.slice(5)];
  const homeCounty = files[home.slice(0, 5)];
  const areas = radii.map((m, i) => ({
    miles: m,
    rows: weights[i].filter(([id]) => row(id)).map(([id, w]) => [row(id), w]),
    missing: weights[i].filter(([id]) => !row(id) && Number(bgs.get(id).properties.AREALAND) > 0).length,
    covered: weights[i].reduce((sum, [, w]) => sum + w, 0), // in whole block groups
    others: [...new Set(weights[i].filter(([id]) => row(id)).map(([id]) => id.slice(0, 5)))]
      .filter(c => c !== home.slice(0, 5)).sort()
      .map(c => ({ fips: c, name: files[c].name, state: files[c].state })),
  }));
  return {
    lon, lat, radii, areas, county: homeCounty.name, state: homeCounty.state, countyFips: home.slice(0, 5),
    indicators: indicators.map(ind => ({
      ...ind,
      areas: areas.map(a => measure(ind, a.rows)),
      county: measure(ind, [[homeCounty.county, 1]]),
      state: measure(ind, [[homeCounty.stateRow, 1]]),
    })),
  };
}

// ---------- words ----------

const whole = n => Math.round(n).toLocaleString('en-US');
const pct = p => (p * 100).toFixed(1) + '%';
const plural = m => m === 1 ? '1 mile' : `${m} miles`;
const isShare = ind => ind.den !== null;
const cell = (ind, v) => v.value === null ? 'n/a' : isShare(ind) ? pct(v.value) : whole(v.value);
const margin = (ind, v) => v.value === null ? '' : '±' + (isShare(ind) ? (v.moe * 100).toFixed(1) : whole(v.moe));
const list = a => a.length < 2 ? a.join('') : a.slice(0, -1).join(', ') + ' and ' + a.at(-1);

const PHRASE = {
  'Children under 18': 'of residents are children under 18',
  'Adults 65 and over': 'of residents are 65 or older',
  'Below the poverty line': 'of people have incomes below the poverty line',
  'Below 200% of the poverty line': 'of people have incomes below twice the poverty line',
  'No health insurance': 'of people have no health insurance',
  'Households with no vehicle': 'of households have no vehicle available',
  'Limited English speaking households': 'of households are limited English speaking',
};

// In open country one block group can be far larger than the circle, which then only repeats its average.
function coarseNote(r) {
  const small = r.areas.filter(a => a.covered < 1).map(a => `${a.miles}-mile`);
  if (!small.length) return '';
  const many = small.length > 1;
  return `The ${list(small)} circle${many ? 's cover' : ' covers'} less than one full block group, the smallest area the survey reports. ` +
    `${many ? 'Their' : 'Its'} figures are averages for a larger area around the site. Try a bigger circle, or use the county.`;
}

// The District of Columbia is its own county and its own state.
const benchmarks = (r, ind) => r.county === r.state ? `${pct(ind.state.value)} in the ${r.state} as a whole`
  : `${pct(ind.county.value)} in ${r.county} and ${pct(ind.state.value)} in ${/^(New York|Washington)$/.test(r.state) ? r.state + ' State' : r.state}`;

function paragraph(r, ind, place) {
  const [a, b] = ind.areas;
  if (ind.areas.some(v => v.value === null)) return 'The survey has no figure for this measure in one of your circles. Try a larger one.';
  if (!isShare(ind)) {
    const noun = ind.label === 'Households' ? 'households are' : 'people live';
    return `About ${whole(a.value)} ${noun} within ${plural(r.radii[0])} of ${place} (90% margin of error: ±${whole(a.moe)})` +
      (b ? `, and about ${whole(b.value)} within ${plural(r.radii[1])} (±${whole(b.moe)}).` : '.');
  }
  const points = v => `±${(v.moe * 100).toFixed(1)}`;
  return `Within ${plural(r.radii[0])} of ${place}, an estimated ${pct(a.value)} ${PHRASE[ind.label]} ` +
    `(90% margin of error: ${points(a)} percentage points), compared with ${benchmarks(r, ind)}.` +
    (b ? ` Within ${plural(r.radii[1])}, the estimate is ${pct(b.value)} (${points(b)} points).` : '');
}

function source(r, tables, universe) {
  const circles = r.radii.length > 1 ? `${r.radii.join('- and ')}-mile straight-line circles` : `a ${r.radii[0]}-mile straight-line circle`;
  return `Source: U.S. Census Bureau, American Community Survey 2020–2024 5-year estimates, table${tables.length > 1 ? 's' : ''} ${tables.join(', ')}` +
    `${universe ? ` (${universe})` : ''}. Block groups weighted by area within ${circles}; county and state are published totals. ` +
    `Calculated with Gard Mjollmile’s grant needs table, gard-ops.github.io/grant-needs-worksheet.`;
}

function boundaryNote(r) {
  const parts = r.areas.filter(a => a.others.length).map(a => {
    const out = a.others.some(c => c.state !== r.state);
    const names = a.others.map(c => c.state === r.state ? c.name : `${c.name}, ${c.state}`);
    const shown = names.length > 6 ? [...names.slice(0, 5), `${names.length - 5} more counties`] : names;
    return `The ${a.miles}-mile circle crosses a ${out ? 'state' : 'county'} line and includes part of ${out && shown.length > 1 ? shown.slice(0, -1).join('; ') + '; and ' + shown.at(-1) : list(shown)}.`;
  });
  return parts.length ? parts.join(' ') + ' If your program can’t serve people there, these numbers don’t describe your service area.' : '';
}

// Is the difference from the county bigger than sampling error? (90%, treating the two as independent.)
function comparisonNote(r, ind) {
  if (!isShare(ind)) return '';
  const close = ind.areas.map((v, i) => [v, r.radii[i]])
    .filter(([v]) => v.value !== null && Math.abs(v.value - ind.county.value) <= Math.hypot(v.moe, ind.county.moe))
    .map(([, m]) => `${m}-mile`);
  return close.length ? `The ${list(close)} ${close.length > 1 ? 'estimates are' : 'estimate is'} too close to the county figure to call higher or lower. The gap is within the survey’s margin of error.` : '';
}

// "3050 PROSPECT AVE, KANSAS CITY, MO, 64128" -> "3050 Prospect Ave, Kansas City, MO"
function readable(matched) {
  const parts = matched.split(', ').filter(p => !/^\d{5}$/.test(p));
  const state = /^[A-Z]{2}$/.test(parts.at(-1)) ? parts.pop() : null;
  const words = parts.map(p => p.split(' ').map(w => /^(N|S|E|W|NE|NW|SE|SW|US|FM)$/.test(w) ? w
    : w.toLowerCase().replace(/(^|[-'])([a-z])/g, (_, a, b) => a + b.toUpperCase())).join(' '));
  return [...words, ...(state ? [state] : [])].join(', ');
}

if (typeof module !== 'undefined') module.exports = { destination, albers, clipRing, ringArea, proportion, readable };
