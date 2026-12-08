// Seeds one venue with the Virtual Playstation floor: stations, categories, accessories, prices, hours, booking rules and games.
// Idempotent by name where the API allows it. Usage:
//   BASE=http://localhost:3001 ORIGIN=http://localhost:3000 EMAIL=... PASSWORD=... VENUE=<venueId> node infra/seed/seed-venue.mjs
// For a live venue with MFA, run the same steps from a signed-in browser session instead (a fresh authenticator code is needed to publish).
const { BASE = 'http://localhost:3001', ORIGIN = 'http://localhost:3000', EMAIL, PASSWORD } = process.env;
let { VENUE } = process.env;
if (!EMAIL || !PASSWORD) throw new Error('EMAIL and PASSWORD are required');

let cookie = '';
const call = async (method, path, body, idem) => {
  const res = await fetch(BASE + path, {
    method,
    headers: { 'content-type': 'application/json', origin: ORIGIN, ...(cookie ? { cookie } : {}), ...(idem ? { 'idempotency-key': `${idem}-${Date.now()}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const set = res.headers.getSetCookie?.() ?? [];
  if (set.length) cookie = set.map((c) => c.split(';')[0]).join('; ');
  const text = await res.text();
  let json; try { json = JSON.parse(text); } catch { json = text; }
  if (!res.ok) throw new Error(`${method} ${path} -> ${res.status} ${text.slice(0, 300)}`);
  return json;
};

await call('POST', '/api/auth/sign-in/email', { email: EMAIL, password: PASSWORD });
if (!VENUE) VENUE = (await call('GET', '/api/v1/admin/venues')).items[0].id;
const v = `/api/v1/admin/venues/${VENUE}`;
const list = async (kind) => (await call('GET', `${v}/${kind}?limit=100&status=all`)).items;
const ensure = async (kind, name, body, key = 'name') => {
  const found = (await list(kind)).find((x) => x[key] === name);
  return found ?? (await call('POST', `${v}/${kind}`, body));
};

// ---- categories (what customers pick) and stations
const T = {};
for (const n of ['PS5 Single Player', 'PS5 Multiplayer', 'VR', 'PC', 'PC + Wheel']) T[n] = (await ensure('station-types', n, { name: n })).id;
const S = {};
const stations = [
  ['PS5-01', 'PS5 Single Player', 1, ['VR']],
  ['PS5-02', 'PS5 Multiplayer', 4, []],
  ['PS5-03', 'PS5 Multiplayer', 4, []],
  ['PS5-04', 'PS5 Multiplayer', 4, []],
  ['PC-01', 'PC', 1, ['PC + Wheel']],
  ['PC-02', 'PC', 1, []],
];
for (const [label, type, maxPlayers, extra] of stations) {
  S[label] = (await ensure('stations', label, { label, typeId: T[type], maxPlayers, extraTypeIds: extra.map((e) => T[e]) }, 'label')).id;
}

// ---- accessories that define the VR and wheel categories
const A = {};
A.vr = (await ensure('accessories', 'VR headset', { name: 'VR headset', totalQty: 1, pricingMode: 'own', compatibleStationIds: [S['PS5-01']] })).id;
A.wheel = (await ensure('accessories', 'Racing wheel', { name: 'Racing wheel', totalQty: 1, pricingMode: 'own', compatibleStationIds: [S['PC-01']] })).id;

// ---- prices: every 30-minute step from 30 to 240; full hours at the hourly rate, a spare half hour at the half-hour rate
const lines = [];
const grid = (targetKind, targetId, playerCount, hour, half, mode = 'base') => {
  for (let k = 1; k <= 8; k++) lines.push({ targetKind, targetId, playerCount, durationMinutes: k * 30, amountMinor: String((Math.floor(k / 2) * hour + (k % 2 ? half : 0)) * 100), mode });
};
grid('station', S['PS5-01'], 1, 130, 90);
for (const l of ['PS5-02', 'PS5-03', 'PS5-04']) for (const [p, h, m] of [[1, 130, 90], [2, 200, 130], [3, 250, 200], [4, 300, 200]]) grid('station', S[l], p, h, m);
for (const l of ['PC-01', 'PC-02']) grid('station', S[l], 1, 100, 60);
grid('accessory', A.vr, null, 300, 200, 'own');
grid('accessory', A.wheel, null, 240, 150, 'own');
const pricing = await call('GET', `${v}/pricing`);
if (pricing.latestVersionNo === 0) await call('POST', `${v}/pricing/versions`, { expectedVersion: 0, payload: { lines } }, 'seed-pricing');

// ---- opening hours 11:00-23:00 every day, booking rules
const sched = await call('GET', `${v}/schedule`);
if (sched.latestVersionNo === 0) {
  await call('POST', `${v}/schedule/versions`, { expectedVersion: 0, payload: { weekly: [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, opensLocal: '11:00', closesLocal: '23:00', overnight: false })), exceptions: [] } }, 'seed-hours');
}
const pol = await call('GET', `${v}/policies`);
if (pol.latestVersionNo.booking_rules === 0) {
  await call('POST', `${v}/policies/versions`, { expectedVersion: 0, payload: { kind: 'booking_rules', slotIntervalMinutes: 30, leadTimeMinutes: 10, horizonDays: 60, allowedDurationsMinutes: [30, 60, 90, 120, 150, 180, 210, 240], maxAccessoriesPerBooking: 1 } }, 'seed-rules');
}

// ---- games from the shop notebook. Notebook PS-1, PS-2, PS-5 are the multiplayer consoles (PS5-02, 03, 04) and PS-3 the single-player one (PS5-01).
const on = (...labels) => labels.map((l) => S[l]);
const games = [
  ['Mortal Kombat', on('PS5-02', 'PS5-03')], ['UFC', on('PS5-02', 'PS5-03')], ['Call of Duty: Modern Warfare', on('PS5-02')], ['WWE', on('PS5-02', 'PS5-03', 'PS5-04')],
  ['Cricket', on('PS5-02', 'PS5-03', 'PS5-04')], ['Asphalt', on('PS5-02', 'PS5-03', 'PS5-04')], ['FIFA 24', on('PS5-02')], ['FIFA 25', on('PS5-03')], ['EA FC 26', on('PS5-04')],
  ['Tekken 8', on('PS5-03')], ['Gran Turismo 7', on('PS5-03', 'PS5-04')], ['Rocket League', on('PS5-04')],
  ['GTA VI', on('PS5-01')], ['Spider-Man 2', on('PS5-01')], ['God of War', on('PS5-01')], ['Black Myth: Wukong', on('PS5-01')], ['Resident Evil Village', on('PS5-01')],
  ['GTA V', on('PS5-01', 'PC-01', 'PC-02')],
  ['Valorant', on('PC-01', 'PC-02')], ['Counter-Strike', on('PC-01', 'PC-02')], ['PUBG', on('PC-01', 'PC-02')], ['Minecraft', on('PC-01', 'PC-02')], ['Fortnite', on('PC-01', 'PC-02')], ['Roblox', on('PC-01', 'PC-02')],
  // Racing titles that use the wheel: only on the PC that has it.
  ['Forza Horizon', on('PC-01'), [A.wheel]], ['F1', on('PC-01'), [A.wheel]], ['Euro Truck Simulator', on('PC-01'), [A.wheel]],
  // VR titles: only with the headset on PS5-01. A title that also runs without VR is listed twice, once plain and once as VR.
  ['Horizon Call of the Mountain', on('PS5-01'), [A.vr]], ['Gran Turismo 7 (VR)', on('PS5-01'), [A.vr]], ['Resident Evil Village (VR)', on('PS5-01'), [A.vr]], ['Roller Coaster (VR)', on('PS5-01'), [A.vr]],
];
const have = new Map((await list('games')).map((g) => [g.name, g]));
for (const [name, compatibleStationIds, compatibleAccessoryIds = []] of games) {
  const body = { name, pricingMode: 'free', compatibleStationIds, compatibleAccessoryIds };
  const g = have.get(name);
  if (!g) await call('POST', `${v}/games`, body);
  else await call('PATCH', `${v}/games/${g.id}`, { ...body, expectedVersion: g.version });
}
console.log(JSON.stringify({ venue: VENUE, categories: Object.keys(T).length, stations: Object.keys(S).length, games: games.length }));
