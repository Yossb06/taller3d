const test = require('node:test'), assert = require('node:assert/strict');
const C = require('../core.js'), Ops = require('../operations-core.js');
const TODAY = '2026-12-11', me = { name: 'Evelyn', brand: 'pink' };

test('texto rápido: los ejemplos de uso diario', () => {
  const p = s => C.parseQuick(s, TODAY);
  assert.deepEqual(p('hoy vendí 350 un llavero'), { kind: 'sale', fields: { description: 'Llavero', date: TODAY, amount: '350', currency: 'MXN', unpaid: false } });
  assert.partialDeepStrictEqual(p('Compré filamento rosa en $297.96'), { kind: 'purchase', fields: { description: 'Filamento rosa', amount: '297.96' } });
  assert.partialDeepStrictEqual(p('vendí 3 llaveros en 150'), { kind: 'sale', fields: { description: '3 llaveros', amount: '150' } });
  assert.partialDeepStrictEqual(p('vendí maceta $1,200 fiado'), { kind: 'sale', fields: { amount: '1200', unpaid: true } });
  assert.partialDeepStrictEqual(p('gasté 120 de envío ayer'), { kind: 'expense', fields: { description: 'Envío', amount: '120', date: '2026-12-10' } });
  assert.partialDeepStrictEqual(p('compré una impresora en 850 dolares'), { kind: 'purchase', fields: { description: 'Impresora', amount: '850', currency: 'USD' } });
  assert.partialDeepStrictEqual(p('compré filamento 1kg 298'), { kind: 'purchase', fields: { amount: '298' } });
  assert.equal(p('hola, ¿cómo vas?'), null);
});

test('texto rápido: impresiones con tiempo y gramos', () => {
  const p = s => C.parseQuick(s, TODAY).fields;
  assert.partialDeepStrictEqual(p('hoy esta impresión tardó 2h 30min y gastó 45g de filamento'), { description: '', hours: 2, minutes: 30, grams: 45, units: 1, failed: 0 });
  assert.partialDeepStrictEqual(p('imprimí 4 llaveros 1.5h 60 g 1 fallida'), { description: '4 llaveros', hours: 1, minutes: 30, grams: 60, units: 4, failed: 1 });
  assert.partialDeepStrictEqual(p('imprimí maceta 2h30 120.5 gramos 2 piezas'), { description: 'Maceta', hours: 2, minutes: 30, grams: 120.5, units: 2 });
  assert.partialDeepStrictEqual(p('imprimí soporte 2h 45g'), { hours: 2, minutes: 0, grams: 45 });
  assert.partialDeepStrictEqual(p('imprimí caja 2 horas y 15 minutos'), { hours: 2, minutes: 15 });
  assert.partialDeepStrictEqual(p('imprimí clip 50 min 8g'), { hours: 0, minutes: 50, grams: 8 });
});

test('los registros que arma la app pasan las reglas del servidor', () => {
  const made = [
    C.build('sale', { description: 'Llavero', amount: '$1,200.50', unpaid: true }, me),
    C.build('purchase', { description: 'Filamento', amount: '297,96', currency: 'USD' }, me),
    C.build('expense', { amount: '120' }, me),
    C.build('production', { units: 4, failed: 1, hours: 2, minutes: 30, printer: 'Flashforge Creator 5', materials: [{ name: 'Rosa', grams: 30.5 }, { name: 'Blanco', grams: 14.25 }, { name: 'Vacío', grams: NaN }] }, me),
  ];
  for (const r of made) assert.deepEqual(Ops.validate(r), [], r.kind);
  assert.equal(made[0].amountMinor, 120050); assert.equal(made[0].payment, 'unpaid');
  assert.equal(made[1].amountMinor, 29796); assert.equal(made[2].description, 'Gasto');
  assert.equal(made[3].grams, 44.75); assert.equal(made[3].printMinutes, 150); assert.equal(made[3].materials.length, 2);
  assert.deepEqual(Ops.validate(C.voidOf(made[0], me)), []);
  assert.notDeepEqual(Ops.validate(C.build('sale', { description: 'x', amount: 'abc' }, me)), []);
});

test('calculadora: precio según la impresora y el canal de venta', () => {
  const cfg = C.cleanConfig('pink', { electricity: 3, risk: 10, materials: [{ name: 'PLA+ genérico', cost: 300 }],
    printers: [{ name: 'Chica', watts: 150, machine: 5 }, { name: 'Grande', watts: 1000, machine: 10 }] });
  const job = { rows: [{ name: 'PLA+ genérico', grams: 100 }], hours: 1, minutes: 90, quantity: 2, margin: 50, round: 1 };
  const q = C.price(job, cfg);
  assert.equal(q.ok, true);
  // material 30 + máquina 12.5 + luz 1.125 = 43.625; +10 % de reserva = 47.9875; entre 2 piezas y margen 50 % -> 47.99 -> $48
  assert.equal(q.price, 48); assert.equal(Math.round(q.totalCost * 10000), 479875);
  // otra impresora: máquina 25 + luz 7.5 -> (30 + 32.5) × 1.1 = 68.75 entre 2 y margen 50 % -> $69
  assert.equal(C.price({ ...job, printer: 'Grande' }, cfg).price, 69);
  // canal con 15 % y $25 por pieza: (47.9875 + 2 × 25) ÷ 2 = 48.99; ÷ (1 − 0.65) = 139.98 -> $140
  const ml = C.price(job, cfg, { percent: 15, fixed: 25 });
  assert.equal(ml.price, 140); assert.equal(Math.round(ml.contribution * 100), 7001);
  assert.equal(C.price(job, cfg, { percent: 60, fixed: 0 }).ok, false); // ganancia + comisión ≥ 100 %
  assert.equal(C.price({ rows: [], hours: 1, minutes: 0, quantity: 1, margin: 50, round: 1 }, cfg).ok, false);
  for (const b of Object.keys(C.BRANDS)) for (const ch of C.defaultConfig(b).channels) assert.equal(C.price(job, C.defaultConfig(b), ch).ok, true);
  // Mercado Libre: el envío que cobra depende del precio. Con $26 y $33 el precio rebasa su tramo; con $38 queda en $178 (menos de $199).
  const libre = { name: 'Mercado Libre', percent: 15, fixed: 63 }, low = C.price(job, cfg, libre);
  assert.equal(low.price, 178); assert.equal(low.parts.fixed, 76);
  assert.equal(C.price({ ...job, quantity: 1, margin: 60 }, cfg, libre).price, 444); // desde $299 aplica el fijo del canal: (47.9875 + 63) ÷ 0.25
  assert.equal(C.price(job, cfg, { ...libre, name: 'Tianguis' }).price, C.price(job, cfg, { percent: 15, fixed: 63 }).price); // la tabla es solo de Mercado Libre
  // Horas con decimales: 1.5 h son 90 min, en la calculadora y al anotar la impresión.
  assert.equal(C.minutesOf('1,5', 15), 105);
  assert.equal(C.price({ ...job, hours: '2.5', minutes: 0 }, cfg).price, 48);
  assert.equal(C.build('production', { units: 1, hours: '1.5', printer: 'X', materials: [{ name: 'Rosa', grams: 5 }] }, me).printMinutes, 90);
});

test('costos: lo que no es válido vuelve al valor de arranque', () => {
  const c = C.cleanConfig('soltech', { electricity: -1, risk: 500, updatedAt: 5, channels: 'no', printers: [{ name: ' Mía ', watts: 'x', machine: 4 }, { name: '' }],
    materials: [{ name: ' Rosa ', cost: 298 }, { name: '', cost: 1 }, { name: 'Gratis', cost: 0 }] });
  assert.equal(c.electricity, C.defaultConfig('soltech').electricity); assert.equal(c.risk, 99); assert.equal(c.updatedAt, '');
  assert.deepEqual(c.materials, [{ name: 'Rosa', cost: 298 }]); assert.deepEqual(c.printers, [{ name: 'Mía', watts: 0, machine: 4 }]);
  assert.deepEqual(c.channels.map(x => x.name), ['En persona', 'Facebook', 'Shopify', 'Mercado Libre']);
  assert.equal(C.cleanConfig('soltech', null).printers[0].name, 'Flashforge Creator 5 Pro');
  assert.deepEqual(C.cleanConfig('yossd', {}).printers.map(p => p.name), ['Creality SPARKX i8', 'Bambu Lab X2D']);
});

test('resumen del mes: respeta anulaciones, marcas, dólares y meses confirmados', () => {
  const sale = C.build('sale', { amount: '350', date: '2026-12-02' }, me), owed = C.build('sale', { amount: '100', date: '2026-12-03', unpaid: true }, me);
  const gone = C.build('sale', { amount: '999', date: '2026-12-04' }, me), other = C.build('sale', { amount: '50', date: '2026-12-04' }, { name: 'Papá José', brand: 'soltech' });
  const usd = C.build('purchase', { amount: '650', currency: 'USD', date: '2026-12-05' }, me), buy = C.build('purchase', { amount: '120', date: '2026-12-05' }, me);
  const old = { ...C.build('purchase', { amount: '300' }, me), id: 'C3D-0007', date: null };
  const print = C.build('production', { units: 4, failed: 1, hours: 2, minutes: 30, printer: 'X', materials: [{ name: 'Rosa', grams: 45 }], date: '2026-12-06' }, me);
  const all = [sale, owed, gone, C.voidOf(gone, me), other, usd, buy, old, print];
  const s = C.summary(all, { 'C3D-0007': '2026-09' }, '2026-12', 'pink');
  assert.deepEqual([s.sales, s.unpaidSales, s.purchases, s.expenses, s.balance, s.usd.purchases], [45000, 10000, 12000, 0, 33000, 65000]);
  assert.deepEqual([s.units, s.failed, s.printMinutes, s.grams], [4, 1, 150, 45]);
  assert.equal(C.summary(all, { 'C3D-0007': '2026-09' }, '2026-09', 'pink').purchases, 30000);
  assert.equal(C.summary(all, {}, '2026-12', '').sales, 50000);
});

test('enlace privado: solo Google y con acceso completo', () => {
  const token = 'a'.repeat(64), url = 'https://script.google.com/macros/s/AKfycb_x-1/exec';
  assert.deepEqual(C.parseLink(` ${url}#acceso=${token} `), { url, token });
  assert.equal(C.parseLink(`https://evil.example/macros/s/x/exec#acceso=${token}`), null);
  assert.equal(C.parseLink(url + '#acceso=corto'), null);
});

test('estado y respaldo: carga tolerante y restauración sin duplicar', () => {
  assert.equal(C.loadState('basura').me.role, '');
  const s = C.newState(), r = C.build('sale', { amount: '10' }, me);
  s.records.push(r); s.pending.push(r.id);
  const copy = C.loadState(JSON.stringify(s)), file = JSON.parse(JSON.stringify(C.backup(s)));
  assert.equal(copy.records.length, 1); assert.equal(copy.link, null);
  const extra = C.build('expense', { amount: '5' }, me); file.records.push(extra);
  assert.equal(C.restore(copy, file), 1); assert.equal(copy.records.length, 2); assert.deepEqual(copy.pending, [r.id, extra.id]);
  assert.throws(() => C.restore(copy, { format: 'otro' }));
  // Lo que ya está aquí no se toca aunque el respaldo lo traiga distinto (aquí pudo ganar el enlace de su foto).
  assert.equal(C.restore(copy, { format: 'SM3D-backup', records: [{ ...r, receiptUrl: '' }, { ...r, note: 'otra' }] }), 0); assert.equal(copy.records.length, 2);
  // Los costos del respaldo entran solo si son más recientes que los de este equipo.
  const cfg = { pink: { ...C.defaultConfig('pink'), updatedAt: '2026-12-01T00:00:00.000Z', pack: 7 } };
  C.restore(copy, { format: 'SM3D-backup', records: [], config: cfg }); assert.equal(copy.config.pink.pack, 7);
  C.restore(copy, { format: 'SM3D-backup', records: [], config: { pink: { ...cfg.pink, updatedAt: '2026-11-01T00:00:00.000Z', pack: 1 } } }); assert.equal(copy.config.pink.pack, 7);
  // Los avisos de «no se pudo subir» y las correcciones en espera sobreviven a cerrar la app.
  copy.errors[r.id] = 'Rechazado'; copy.after.x = 'y';
  const again = C.loadState(JSON.stringify(copy)); assert.equal(again.errors[r.id], 'Rechazado'); assert.deepEqual(again.after, { x: 'y' });
});

// Servidor de mentira con el mismo contrato que 93_Google/Movil.gs.
function fakeServer(reject = () => false) {
  const db = [], calls = [];
  const api = async body => {
    calls.push(body);
    if (body.action === 'photo') return { ok: true, url: 'https://drive.example/' + body.name };
    for (const r of body.records) { const why = reject(r); if (why) throw Object.assign(Error(why === true ? 'Rechazado: ' + r.description : why), { server: true }); }
    for (const r of body.records) if (!db.some(x => x.id === r.id)) db.push(JSON.parse(JSON.stringify(r)));
    return { ok: true, context: { role: 'evelyn', brand: 'pink', materials: { pink: [{ id: 'a', name: 'Rosa SUNLU', cost: 297.96 }] } }, records: db, confirmedMonths: {}, config: {} };
  };
  return { db, calls, api };
}
const noPhotos = { get: async () => null, del: async () => {} };

test('sincronizar: sube lo pendiente en lotes, adopta el rol y el catálogo del servidor', async () => {
  const s = C.newState(), srv = fakeServer();
  for (let i = 0; i < 23; i++) { const r = C.build('sale', { amount: String(i + 1) }, me); s.records.push(r); s.pending.push(r.id); }
  srv.db.push(C.build('purchase', { description: 'De otro teléfono', amount: '9' }, me));
  await C.sync(s, srv.api, noPhotos);
  assert.deepEqual(srv.calls.map(c => c.records.length), [20, 3]);
  assert.equal(s.pending.length, 0); assert.equal(s.records.length, 24); assert.equal(s.me.role, 'evelyn'); assert.equal(s.me.brand, 'pink');
  assert.deepEqual(s.config.pink.materials, [{ name: 'Rosa SUNLU', cost: 297.96 }]); assert.ok(s.lastSync);
  await C.sync(s, srv.api, noPhotos); // sin pendientes: solo consulta
  assert.equal(srv.calls.at(-1).records.length, 0);
});

test('sincronizar: un registro rechazado no detiene a los demás y sin red nada se pierde', async () => {
  const s = C.newState(), srv = fakeServer(r => r.description === 'malo');
  const good = C.build('sale', { description: 'bueno', amount: '1' }, me), bad = C.build('sale', { description: 'malo', amount: '2' }, me);
  s.records.push(good, bad); s.pending.push(good.id, bad.id);
  await C.sync(s, srv.api, noPhotos);
  assert.deepEqual(s.pending, [bad.id]); assert.match(s.errors[bad.id], /Rechazado/); assert.equal(s.records.length, 2);
  const offline = async () => { throw new TypeError('Failed to fetch'); };
  await assert.rejects(C.sync(s, offline, noPhotos));
  assert.deepEqual(s.pending, [bad.id]); assert.equal(s.records.length, 2);
});

test('sincronizar: «ya me pagaron» no duplica la venta si otra persona la anuló antes', async () => {
  const sale = C.build('sale', { description: 'Fiado', amount: '100', unpaid: true }, me);
  const make = why => { // el equipo tiene la venta ya subida y, pendientes, su anulación, la copia pagada y un gasto aparte
    const s = C.newState(), srv = fakeServer(r => r.kind === 'void' && why), v = C.voidOf(sale, me, 'Se pagó'), paid = { ...sale, id: C.uid(), payment: 'paid' }, other = C.build('expense', { amount: '5' }, me);
    s.records.push(sale, v, paid, other); s.pending.push(v.id, paid.id, other.id); s.after[paid.id] = v.id; srv.db.push(sale);
    return { s, srv, v, paid, other };
  };
  let t = make('El registro ya estaba anulado. Actualiza el historial.');
  assert.deepEqual(await C.sync(t.s, t.srv.api, noPhotos), { dropped: 2 });
  assert.deepEqual(t.srv.db.map(r => r.id), [sale.id, t.other.id]); assert.deepEqual(t.s.records.map(r => r.id), [sale.id, t.other.id]);
  assert.deepEqual(t.s.pending, []); assert.deepEqual(t.s.after, {}); assert.deepEqual(t.s.errors, {});
  // Rechazo pasajero: la anulación y la copia siguen pendientes, y la copia no sube sola.
  t = make('Hay otro guardado en curso. Reintenta en unos segundos.');
  assert.deepEqual(await C.sync(t.s, t.srv.api, noPhotos), { dropped: 0 });
  assert.deepEqual(t.s.pending, [t.v.id, t.paid.id]); assert.deepEqual(t.srv.db.map(r => r.id), [sale.id, t.other.id]);
  assert.equal(t.s.after[t.paid.id], t.v.id); assert.match(t.s.errors[t.paid.id], /otro guardado/);
  // Un pendiente cuyo registro ya no existe no atora la cola.
  t.s.pending.push('fantasma'); t.srv.api = fakeServer().api;
  await C.sync(t.s, t.srv.api, noPhotos); assert.deepEqual(t.s.pending, []);
});

test('sincronizar: la foto sube antes y su enlace viaja en el registro', async () => {
  const s = C.newState(), srv = fakeServer(), r = C.build('purchase', { amount: '298' }, me), store = new Map([[r.id, 'BASE64']]);
  s.records.push(r); s.pending.push(r.id); s.photos.push(r.id);
  await C.sync(s, srv.api, { get: async id => store.get(id), del: async id => store.delete(id) });
  assert.deepEqual(srv.calls.map(c => c.action), ['photo', 'sync']);
  assert.equal(srv.db[0].receiptUrl, 'https://drive.example/' + r.id); assert.equal(store.size, 0); assert.deepEqual(s.photos, []);
  assert.deepEqual(Ops.validate(srv.db[0]), []);
});

test('costos compartidos: gana el guardado más reciente', () => {
  const s = C.newState(); s.config.pink.updatedAt = '2026-12-01T00:00:00.000Z'; s.config.pink.pack = 7;
  C.applyServer(s, { records: [], config: { pink: { updatedAt: '2026-11-01T00:00:00.000Z', pack: 1 } } });
  assert.equal(s.config.pink.pack, 7);
  C.applyServer(s, { records: [], config: { pink: { updatedAt: '2026-12-05T00:00:00.000Z', pack: 9 } } });
  assert.equal(s.config.pink.pack, 9);
});

test('letras grandes: activadas para Papá José y cada equipo recuerda su elección', () => {
  const s = C.newState(); assert.equal(C.big(s), false);
  s.me.role = 'jose'; assert.equal(C.big(s), true);
  s.me.big = false; assert.equal(C.big(C.loadState(JSON.stringify(s))), false);
  assert.equal(C.loadState(JSON.stringify({ me: { role: 'owner', big: 'sí' } })).me.big, undefined);
});
