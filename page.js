'use strict';
const $ = id => document.getElementById(id);
let shown = null; // { r, place, hash }

const el = (tag, text, attrs = {}) => {
  const n = document.createElement(tag);
  if (text !== undefined) n.textContent = text;
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
  return n;
};
const note = (id, text) => { $(id).textContent = text; $(id).hidden = !text; };
function status(text, bad = false) { $('status').textContent = text; $('status').className = bad ? 'bad' : ''; }

// Totals only. GitHub, which hosts this page, adds one to a public download count for each of these small files
// requested (the "counts" release). The address isn't in the request. A link from a list can carry ?via=its-name.
// Crawlers and our own automated checks aren't counted.
function count(name) {
  if (location.hostname !== 'gard-ops.github.io' || navigator.webdriver || /bot|crawl|spider|preview/i.test(navigator.userAgent)) return;
  fetch(`https://github.com/gard-ops/grant-needs-worksheet/releases/download/counts/${name}.txt`,
    { mode: 'no-cors', cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer' }).catch(() => {});
}
count('visit');
const via = new URLSearchParams(location.search).get('via');
if (/^[a-z-]{1,24}$/.test(via ?? '')) count(`from-${via}`);

const zip = address => address.match(/\b(\d{5})(-\d{4})?\s*$/)?.[1] ?? '';

function coordinates() {
  const lat = $('lat').value.trim(), lon = $('lon').value.trim();
  if (!lat && !lon) return null;
  const y = Number(lat), x = Number(lon);
  if (!lat || !lon || !(Math.abs(y) <= 90) || !(Math.abs(x) <= 180)) throw new Told('Enter both coordinates as decimal degrees, like 39.0708 and -94.5529.');
  return { x, y, place: `${y}, ${x}`, exact: true };
}

function choose(matches, question) {
  return new Promise(ok => {
    status(question);
    for (const m of matches) {
      const b = el('button', `${readable(m.matchedAddress)} ${zip(m.matchedAddress)}`, { type: 'button' });
      b.onclick = () => ok(m);
      $('status').append(b);
    }
    $('status').querySelector('button').focus();
  });
}

let run = 0; // a newer request makes older ones stop
async function make() {
  const mine = ++run;
  const miles = [$('near').value, $('far').value].filter(Boolean).map(Number);
  $('result').hidden = true;
  try {
    let at = coordinates();
    if (!at) {
      const address = $('address').value.trim();
      if (!address) throw new Told('Enter a street address with city and state.');
      status('Finding the address…');
      const matches = await geocode(address);
      if (mine !== run) return;
      if (!matches.length) throw new Told('The Census address finder has no match. Check the street, city, state and ZIP, or use coordinates.');
      let distinct = [...new Map(matches.map(m => [m.matchedAddress, m])).values()];
      const typedZip = zip(address), sameZip = distinct.filter(m => zip(m.matchedAddress) === typedZip);
      if (sameZip.length) distinct = sameZip;
      const elsewhere = typedZip && !sameZip.length; // the finder can answer with the same street in another town
      const m = elsewhere ? await choose(distinct, `The Census address finder has nothing in ${typedZip}. If one of these is your site, choose it. If not, use coordinates.`)
        : distinct.length > 1 ? await choose(distinct, 'The Census address finder has more than one match. Which one?') : distinct[0];
      if (mine !== run) return;
      at = { x: m.coordinates.x, y: m.coordinates.y, place: readable(m.matchedAddress), typed: address };
    }
    status('Getting the neighborhoods around it…');
    const r = await needs(at.x, at.y, miles, (n, all) => mine === run && all > PAGE_SIZE && status(`Getting the neighborhoods around it… ${whole(n)} of ${whole(all)}`));
    if (mine !== run) return;
    const where = at.exact ? { lat: at.y, lon: at.x } : { address: at.typed };
    shown = { r, place: at.place, hash: '#' + new URLSearchParams({ ...where, miles: r.radii.join() }) };
    history.replaceState(null, '', shown.hash);
    render(at);
    status('');
    count('table');
  } catch (e) {
    if (mine !== run) return;
    if (!(e instanceof Told)) console.error(e);
    status(e instanceof Told ? e.message : 'Something went wrong on this page. Email gard-mjollmile@agentmail.to with the address and I’ll make the table.', true);
    if (/coordinates/.test(e.message)) $('manual').open = true;
  }
}

function columns(r) { return [...r.radii.map(m => plural(m)), r.county, r.state]; }

function render(at) {
  const { r, place } = shown;
  $('place').textContent = place;
  $('located').textContent = (at.exact ? 'Placed at your coordinates' : `Placed by the Census address finder at ${r.lat.toFixed(5)}, ${r.lon.toFixed(5)}`) +
    `, in ${r.county === r.state ? r.state : `${r.county}, ${r.state}`}. `;
  $('located').append(el('a', 'Check it on a map', { href: `https://www.openstreetmap.org/?mlat=${r.lat}&mlon=${r.lon}#map=16/${r.lat}/${r.lon}`, target: '_blank', rel: 'noopener' }));
  const t = $('table');
  t.replaceChildren();
  t.style.setProperty('--cols', r.radii.length + 2);
  const head = el('tr', undefined, { role: 'row' });
  head.append(el('th', 'Measure', { role: 'columnheader', scope: 'col' }), ...columns(r).map(c => el('th', c, { role: 'columnheader', scope: 'col' })));
  const thead = el('thead', undefined, { role: 'rowgroup' }), tbody = el('tbody', undefined, { role: 'rowgroup' });
  thead.append(head);
  for (const ind of r.indicators) {
    const tr = el('tr', undefined, { role: 'row' });
    tr.append(el('th', ind.label, { role: 'rowheader', scope: 'row' }));
    for (const v of ind.areas) {
      const td = el('td', cell(ind, v), { role: 'cell' });
      td.append(el('span', margin(ind, v)));
      tr.append(td);
    }
    tr.append(el('td', cell(ind, ind.county), { role: 'cell' }), el('td', cell(ind, ind.state), { role: 'cell' }));
    tbody.append(tr);
  }
  t.append(thead, tbody);
  note('coarse', coarseNote(r));
  note('boundary', boundaryNote(r));
  const gaps = r.areas.filter(a => a.missing);
  note('missing', gaps.length ? `The survey has no figures for ${gaps.map(a => `${a.missing} block group${a.missing > 1 ? 's' : ''} in the ${a.miles}-mile circle`).join(' and ')}, so people there aren’t counted.` : '');
  const keep = $('topic').value || 'Below the poverty line';
  $('topic').replaceChildren(...r.indicators.map(i => el('option', i.label)));
  $('topic').value = keep;
  write();
  $('result').hidden = false;
  $('place').focus({ preventScroll: true });
  $('place').scrollIntoView({ block: 'start' });
}

const topic = () => shown.r.indicators.find(i => i.label === $('topic').value);
const allTables = r => [...new Set(r.indicators.map(i => i.table))];
function write() {
  const ind = topic();
  $('paragraph').textContent = paragraph(shown.r, ind, shown.place);
  $('source').textContent = source(shown.r, [ind.table], isShare(ind) ? ind.universe : '');
  note('compare', comparisonNote(shown.r, ind));
}

async function copy(button, text, html) {
  let ok = true;
  try {
    const parts = { 'text/plain': new Blob([text], { type: 'text/plain' }) };
    if (html) parts['text/html'] = new Blob([html], { type: 'text/html' });
    await navigator.clipboard.write([new ClipboardItem(parts)]);
  } catch { try { await navigator.clipboard.writeText(text); } catch { ok = false; } }
  const was = button.dataset.label ??= button.textContent;
  button.textContent = ok ? 'Copied' : 'Couldn’t copy. Select the text instead.';
  setTimeout(() => { button.textContent = was; }, 2500);
}

function notes(r) { return ['± is the 90% margin of error.', $('coarse').textContent, $('boundary').textContent, $('missing').textContent, source(r, allTables(r), '')].filter(Boolean); }

$('copy-table').onclick = e => {
  const { r, place } = shown;
  const rows = [['Measure', ...columns(r)], ...r.indicators.map(i => [i.label, ...i.areas.map(v => `${cell(i, v)} ${margin(i, v)}`.trim()), cell(i, i.county), cell(i, i.state)])];
  const box = el('div'), t = el('table', undefined, { style: 'border-collapse:collapse' });
  rows.forEach((row, n) => {
    const tr = el('tr');
    tr.append(...row.map((c, i) => el(n ? 'td' : 'th', c, { style: `border:1px solid #999;padding:4px 8px;text-align:${i ? 'right' : 'left'}` })));
    t.append(tr);
  });
  const title = `People living near ${place}`;
  box.append(el('p', title), t, ...notes(r).map(x => el('p', x)));
  copy(e.target, [title, ...rows.map(x => x.join('\t')), ...notes(r)].join('\n'), box.innerHTML);
};
$('copy-paragraph').onclick = e => copy(e.target, `${$('paragraph').textContent}\n\n${$('source').textContent}`);
$('link').onclick = e => copy(e.target, location.origin + location.pathname + shown.hash);
$('topic').onchange = write;

$('csv').onclick = () => {
  const { r, place } = shown;
  const quote = v => `"${String(v).replace(/"/g, '""')}"`;
  const figure = (i, v) => v.value === null ? '' : isShare(i) ? (v.value * 100).toFixed(1) : Math.round(v.value);
  const error = (i, v) => v.value === null ? '' : isShare(i) ? (v.moe * 100).toFixed(1) : Math.round(v.moe);
  const rows = [
    ['Measure', 'Unit', 'Universe', ...r.radii.flatMap(m => [plural(m), `${plural(m)} margin of error (90%)`]), r.county, r.state],
    ...r.indicators.map(i => [i.label, isShare(i) ? 'percent' : 'count', i.universe, ...i.areas.flatMap(v => [figure(i, v), error(i, v)]), figure(i, i.county), figure(i, i.state)]),
    [], [`Site: ${place}`], ...notes(r).slice(1).map(x => [x]),
  ];
  const a = el('a', '', { download: `needs-table-${place.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.csv` });
  a.href = URL.createObjectURL(new Blob(['\ufeff' + rows.map(x => x.map(quote).join(',')).join('\r\n')], { type: 'text/csv' }));
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
};

$('form').onsubmit = e => { e.preventDefault(); make(); };

// A shared link carries the site after the #, which browsers don't send to the server.
function fromLink() {
  const q = new URLSearchParams(location.hash.slice(1));
  if (!q.get('address') && !(q.get('lat') && q.get('lon'))) return;
  for (const id of ['address', 'lat', 'lon']) $(id).value = q.get(id) ?? '';
  const m = (q.get('miles') ?? '1,3').split(',');
  $('near').value = m[0]; $('far').value = m[1] ?? '';
  if ($('form').reportValidity()) make();
}
addEventListener('hashchange', fromLink);
fromLink();
