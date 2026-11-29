/* Run with Node.js. Tests actual published geometry and data, no DOM dependency. */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.join(__dirname, '..');
const read = name => JSON.parse(fs.readFileSync(path.join(root, 'data', name+'.json'), 'utf8'));
const d3 = require('../vendor/d3.v7.min.js');
const topojson = require('../vendor/topojson-client.min.js');
const geo = require('../projections.js')(d3,topojson,read('states'));
const airports=read('airports'),routes=read('routes'),metadata=read('metadata');
assert.equal(geo.features.length,51,'50 states and DC');
for(const f of geo.features) {
  const p=geo.statePath(f);
  assert(p && !/NaN|Infinity/.test(p),`${f.id}: valid state path`);
  const bounds=d3.geoPath(geo.projection(f.id)).bounds(f);
  assert(bounds.flat().every(Number.isFinite));
  assert(bounds[0][0]>=0 && bounds[1][0]<=1200 && bounds[0][1]>=0 && bounds[1][1]<=630,`${f.id}: state inside canvas`);
}
const points=new Map();
for(const a of airports) {
  const [x,y]=geo.point(a);points.set(a.id,[x,y]);
  assert(Number.isFinite(x)&&Number.isFinite(y),`${a.iata}: finite projected coordinates`);
  assert(x>=0&&x<=1200&&y>=0&&y<=630,`${a.iata}: airport inside canvas`);
}
const main=geo.projection('WA');
const a=main([-123,49]),b=main([-95,49]);
assert(Math.abs(a[1]-b[1])<1e-9,'49th parallel is horizontal');
assert(Math.abs(main([-100,25])[0]-main([-100,49])[0])<1e-9,'Meridians are vertical');
const ak=geo.projection('AK'),hi=geo.projection('HI');
assert(Math.abs(ak([-165,60])[1]-ak([-140,60])[1])<1e-9,'Alaska latitude lines remain horizontal');
assert(ak([-150,61])[0]<main([-122,47])[0],'Alaska left of Washington');
assert(ak([-150,61])[1]<main([-122,47])[1],'Alaska above Washington');
assert(hi([-158,21])[0]<main([-119,36])[0],'Hawaii left of California');
assert(hi([-158,21])[1]>main([-119,36])[1],'Hawaii below California');
const pairs=new Set();
for(const r of routes) {
  assert(points.has(r.source)&&points.has(r.target));
  const key=[r.source,r.target].sort().join(':');assert(!pairs.has(key),'Unique unordered routes');pairs.add(key);
  assert(Number.isSafeInteger(r.passengers)&&r.passengers>0);assert(Number.isSafeInteger(r.flights)&&r.flights>0);
  const p=geo.curve(points.get(r.source),points.get(r.target));
  assert(!/NaN|Infinity/.test(p));assert(p.startsWith(`M${points.get(r.source).join(',')}Q`));assert(p.endsWith(points.get(r.target).join(',')));
}
assert.equal(airports.length,metadata.airportCount);assert.equal(routes.length,metadata.routeCount);
assert.equal(airports.length,Math.min(metadata.airportLimit,metadata.eligibleAirportCount));
assert.equal(new Set(airports.map(a=>a.id)).size,airports.length);
assert.equal(new Set(airports.map(a=>a.iata)).size,airports.length);
for(const code of ['ANC','ORD','HNL','LSE','LAX','MSP','SEA']) {
  if(metadata.airportLimit>=500)assert(airports.some(a=>a.iata===code),`${code} in full network`);
}
console.log(`PASS: 51 state geometries, straight parallels and meridians, ${airports.length} airport projections, ${routes.length} unique routes with exact projected endpoints.`);
