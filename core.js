/* Lógica de la app sin pantalla: registros, texto rápido, costos, resumen y sincronización.
   Pruebas: node --test tests/ */
const Core3D = (() => {
  'use strict';
  const Ops = typeof Ops3D !== 'undefined' ? Ops3D : require('./operations-core.js');
  const quote = typeof calculateQuote !== 'undefined' ? calculateQuote : require('./calculator.js').calculateQuote;

  // Los nombres de responsable son los que valida el servidor de Google.
  const ROLES = {
    owner: { name: 'Dirección', label: 'Yoss · las tres marcas', brand: null },
    jose: { name: 'Papá José', label: 'Papá José · Soltech', brand: 'soltech' },
    evelyn: { name: 'Evelyn', label: 'Evelyn · PinkMatter', brand: 'pink' },
  };
  const BRANDS = {
    yossd: { name: 'Yossd', color: '#4F46B8', printer: 'Creality SPARKX i8' },
    pink: { name: 'PinkMatter', color: '#B4477E', printer: 'Flashforge Creator 5' },
    soltech: { name: 'Soltech', color: '#246B80', printer: 'Flashforge Creator 5 Pro' },
  };
  const KINDS = {
    sale: { label: 'Venta', plural: 'Ventas', verb: 'Vendí', icon: '💰', ask: '¿Qué vendiste?', eg: 'Llavero de corazón' },
    purchase: { label: 'Compra', plural: 'Compras', verb: 'Compré', icon: '🛒', ask: '¿Qué compraste?', eg: 'Filamento rosa 1 kg' },
    expense: { label: 'Gasto', plural: 'Gastos', verb: 'Gasté', icon: '💸', ask: '¿En qué gastaste?', eg: 'Envío, luz, comisión' },
    production: { label: 'Impresión', plural: 'Impresiones', verb: 'Imprimí', icon: '🖨️', ask: '¿Qué imprimiste?', eg: 'Maceta chica' },
  };

  const uid = () => [...crypto.getRandomValues(new Uint8Array(16))].map(b => b.toString(16).padStart(2, '0')).join('');
  const int = v => { const n = Number(v); return Number.isFinite(n) ? Math.trunc(n) : NaN; };
  const num = (v, fallback) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : fallback);
  const plain = s => String(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  // "$1,200.50" -> "1200.50"; la coma decimal ("350,50") la entiende Ops.moneyMinor.
  const cleanAmount = s => String(s ?? '').replace(/[$\s]/g, '').replace(/,(?=\d{3}(?:\D|$))/g, '');

  /* ---------- Costos por marca ---------- */
  // Valores de arranque para que la calculadora sirva desde el primer día; cada marca los cambia en Ajustes.
  const defaultConfig = brand => ({
    updatedAt: '', machine: 5, power: 0.15, electricity: 3, laborRate: 0, risk: 10, pack: 0, margin: 50,
    printer: BRANDS[brand].printer, materials: [{ name: 'PLA+ genérico', cost: 300 }],
  });
  // Lo que llega del almacenamiento, de un respaldo o del servidor se normaliza antes de usarse.
  function cleanConfig(brand, raw) {
    const d = defaultConfig(brand), c = raw && typeof raw === 'object' ? raw : {};
    const materials = (Array.isArray(c.materials) ? c.materials : [])
      .filter(m => m && typeof m.name === 'string' && m.name.trim() && num(m.cost, 0) > 0)
      .slice(0, 60).map(m => ({ name: m.name.trim().slice(0, 100), cost: m.cost }));
    return {
      updatedAt: typeof c.updatedAt === 'string' ? c.updatedAt : '',
      machine: num(c.machine, d.machine), power: num(c.power, d.power), electricity: num(c.electricity, d.electricity),
      laborRate: num(c.laborRate, d.laborRate), risk: Math.min(num(c.risk, d.risk), 99), pack: num(c.pack, d.pack),
      margin: Math.min(num(c.margin, d.margin), 95),
      printer: typeof c.printer === 'string' && c.printer.trim() ? c.printer.trim().slice(0, 100) : d.printer,
      materials: materials.length ? materials : d.materials,
    };
  }
  // Precio sugerido con el motor probado del sistema anterior (calculator.js).
  function price(f, cfg) {
    const cost = name => (cfg.materials.find(m => m.name === name) || cfg.materials[0]).cost;
    const total = int(f.hours || 0) * 60 + int(f.minutes || 0);
    return quote({
      quantity: int(f.quantity), hours: Math.floor(total / 60), minutes: total % 60,
      rows: (f.rows || []).filter(r => r.grams > 0).map(r => ({ name: r.name, grams: r.grams, cost: cost(r.name) })),
      laborMinutes: f.laborMinutes || 0, shipping: f.shipping || 0, other: f.other || 0,
      margin: f.margin, round: f.round, manual: null,
    }, cfg, { percent: f.feePercent || 0, fixed: f.feeFixed || 0 });
  }

  /* ---------- Registros (mismo formato que valida el servidor) ---------- */
  function build(kind, f, who) {
    const r = {
      id: uid(), kind, brand: who.brand, operator: who.name, date: f.date || Ops.today(),
      description: String(f.description || '').trim().slice(0, 160) || (KINDS[kind] || {}).label || '',
      amountMinor: null, currency: 'MXN', payment: 'none', units: 0, failed: 0, printMinutes: 0, laborMinutes: 0,
      grams: null, printer: '', category: String(f.category || ''), channel: String(f.channel || ''),
      note: String(f.note || '').trim(), receiptUrl: '', ref: '', createdAt: new Date().toISOString(), source: 'App móvil',
    };
    if (kind === 'production') {
      Object.assign(r, {
        units: int(f.units || 0), failed: int(f.failed || 0), printMinutes: int(f.hours || 0) * 60 + int(f.minutes || 0),
        laborMinutes: int(f.laborMinutes || 0), printer: String(f.printer || '').trim(),
      });
      const materials = (f.materials || []).filter(m => m.name && m.grams > 0).map(m => ({ name: String(m.name).trim(), grams: Math.round(m.grams * 100) / 100 }));
      if (materials.length) { r.materials = materials; r.grams = Ops.materialTotal(materials); }
    } else if (kind === 'void') {
      r.ref = f.ref; r.note = r.note || 'Anulado desde la app';
    } else {
      r.amountMinor = Ops.moneyMinor(cleanAmount(f.amount));
      r.currency = f.currency === 'USD' ? 'USD' : 'MXN';
      r.payment = f.unpaid ? 'unpaid' : 'paid';
    }
    return r;
  }
  const voidOf = (r, who, note) => build('void', { ref: r.id, description: 'Anulación: ' + r.description, note }, { name: who.name, brand: r.brand });

  /* ---------- Texto rápido: "vendí 350 un llavero" ---------- */
  const UNIT = /^\s*(?:kg|g|gr|grs|gramos?|h|hr|hrs|horas?|min|mins|minutos?|pz|pzas?|piezas?|mm|cm)\b/;
  const GRAMS = /(\d+(?:[.,]\d+)?)\s*(?:g|gr|grs|gramos?)\b/;
  // "2h", "2h30", "2 h 30 min", "1.5 horas", "2 horas y 30 minutos"
  const HOURS = /(\d+(?:[.,]\d+)?)\s*(?:h|hr|hrs|horas?)(?:(\d{1,2})(?:\s*(?:m|min|mins|minutos?))?(?![\d.,\w])|\b(?:\s*(?:y\s+|con\s+)?(\d{1,2})\s*(?:m|min|mins|minutos?)\b)?)/;
  const EDGE = new Set(['hoy', 'ayer', 'antier', 'esta', 'este', 'la', 'el', 'los', 'las', 'un', 'una', 'unos', 'unas', 'de', 'del', 'en', 'por', 'y', 'a', 'que', 'se', 'con', 'me']);

  function parseQuick(text, today = Ops.today()) {
    const src = String(text || '').normalize('NFC').trim(), t = plain(src); // misma longitud: los índices de t valen en src
    const has = re => re.test(t), cuts = []; // cuts: tramos ya interpretados, no van a la descripción
    const take = re => { const m = re.exec(t); if (m) cuts.push([m.index, m.index + m[0].length]); return m; };
    const kind = has(/\bvend/) ? 'sale' : has(/\bcompr/) ? 'purchase'
      : has(/\b(imprim|impres|produj)/) || has(GRAMS) || has(HOURS) ? 'production'
      : has(/\b(gast\w*|pagu\w*|pago)\b/) ? 'expense' : null;
    if (!kind) return null;

    const f = { description: '', date: today };
    const back = take(/\b(antier|anteayer|antes de ayer)\b/) ? 2 : take(/\bayer\b/) ? 1 : 0;
    take(/\bhoy\b/);
    if (back) { const d = new Date(today + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() - back); f.date = d.toISOString().slice(0, 10); }
    take({ sale: /\b(?:ya\s+)?vend\w*/, purchase: /\bcompr\w*/, expense: /\b(?:gast\w*|pagu\w*|pago)\b/, production: /\b(?:imprim|produj)\w*/ }[kind]);

    if (kind === 'production') {
      const g = take(GRAMS), h = take(HOURS), tail = h && (h[2] || h[3]);
      const mins = tail ? null : take(/(\d+)\s*(?:min|mins|minutos?)\b/);
      const total = Math.round((h ? Number(h[1].replace(',', '.')) * 60 : 0) + Number(tail || 0) + (mins ? Number(mins[1]) : 0));
      f.hours = Math.floor(total / 60); f.minutes = total % 60;
      if (g) f.grams = Number(g[1].replace(',', '.'));
      const bad = take(/(\d+)\s*(?:fallidas?|fallaron|fallas?|malas?)\b/), pcs = take(/(\d+)\s*(?:piezas?|pzas?|pz|unidades)\b/);
      f.failed = bad ? Number(bad[1]) : 0; f.units = pcs ? Number(pcs[1]) : null;
      for (const re of [/\btard\w*/, /\b(?:se\s+)?gast\w*/, /\bimpresion\b/, /\b(?:de\s+)?filamento\b/]) take(re);
    } else {
      // Importe: gana el que trae $ o moneda, luego el que va tras "en/por", luego el número más grande.
      let best = null;
      for (const m of t.matchAll(/(\b(?:en|por)\s+)?(\$\s*)?(\d{1,3}(?:,\d{3})+|\d+)([.,]\d{1,2})?(\s*(?:pesos|mxn|usd|dolares|dlls?)\b)?/g)) {
        const end = m.index + m[0].length;
        if (!m[2] && !m[5] && UNIT.test(t.slice(end))) continue; // "1 kg", "250 g": no es dinero
        const amount = m[3].replace(/,/g, '') + (m[4] ? '.' + m[4].slice(1) : ''), score = (m[2] || m[5] ? 2 : 0) + (m[1] ? 1 : 0);
        if (!best || score > best.score || (score === best.score && Number(amount) > Number(best.amount))) best = { amount, score, cut: [m.index, end], unit: m[5] || '' };
      }
      if (best) { f.amount = best.amount; cuts.push(best.cut); }
      f.currency = /usd|dolar|dll/.test(best ? best.unit : '') || has(/\b(usd|dolares|dlls?)\b/) ? 'USD' : 'MXN';
      f.unpaid = has(/\b(fiado|pendiente|debe|deben|por cobrar|por pagar|a credito)\b/);
    }

    let rest = '', pos = 0;
    for (const [a, b] of cuts.sort((x, y) => x[0] - y[0])) { if (a > pos) rest += src.slice(pos, a) + ' '; pos = Math.max(pos, b); }
    const words = (rest + src.slice(pos)).replace(/^[\s,.;:$-]+|[\s,.;:$-]+$/g, '').split(/\s+/).filter(Boolean);
    const filler = w => EDGE.has(plain(w).replace(/[^a-z]/g, ''));
    while (words.length && filler(words[0])) words.shift();
    while (words.length && filler(words[words.length - 1])) words.pop();
    f.description = words.join(' ').replace(/^./, c => c.toUpperCase());
    if (kind === 'production' && f.units === null) { const lead = /^(\d+)\s+\S/.exec(f.description); f.units = lead ? Number(lead[1]) : 1; }
    return { kind, fields: f };
  }

  /* ---------- Resumen del mes ---------- */
  const monthOf = (r, months) => (r.date ? r.date.slice(0, 7) : (months && months[r.id]) || '');
  // Importes en centavos. Los dólares van aparte: no se convierten.
  function summary(records, months, month, brand) {
    const s = { sales: 0, unpaidSales: 0, purchases: 0, expenses: 0, usd: { sales: 0, purchases: 0, expenses: 0 }, units: 0, failed: 0, printMinutes: 0, grams: 0, count: 0 };
    for (const r of Ops.active(records)) {
      if ((brand && r.brand !== brand) || (month && monthOf(r, months) !== month)) continue;
      s.count++;
      if (r.kind === 'production') { s.units += r.units; s.failed += r.failed; s.printMinutes += r.printMinutes; s.grams += r.grams || 0; continue; }
      const key = { sale: 'sales', purchase: 'purchases', expense: 'expenses' }[r.kind];
      if (!key) continue;
      if (r.currency === 'USD') { s.usd[key] += r.amountMinor; continue; }
      s[key] += r.amountMinor;
      if (r.kind === 'sale' && r.payment !== 'paid') s.unpaidSales += r.amountMinor;
    }
    s.grams = Math.round(s.grams * 100) / 100;
    s.balance = s.sales - s.purchases - s.expenses;
    return s;
  }

  /* ---------- Estado guardado en el equipo ---------- */
  const newState = () => ({
    me: { role: '', brand: 'yossd' }, records: [], pending: [], photos: [], errors: {},
    config: Object.fromEntries(Object.keys(BRANDS).map(b => [b, defaultConfig(b)])), link: null, months: {}, lastSync: '',
  });
  function loadState(raw) {
    const s = newState();
    let d; try { d = JSON.parse(raw); } catch { return s; }
    if (!d || typeof d !== 'object') return s;
    if (d.me && ROLES[d.me.role]) s.me.role = d.me.role;
    if (d.me && BRANDS[d.me.brand]) s.me.brand = d.me.brand;
    if (Array.isArray(d.records)) s.records = d.records.filter(r => r && typeof r.id === 'string');
    for (const k of ['pending', 'photos']) if (Array.isArray(d[k])) s[k] = d[k].filter(x => typeof x === 'string');
    for (const b of Object.keys(BRANDS)) s.config[b] = cleanConfig(b, d.config && d.config[b]);
    s.link = (d.link && parseLink(d.link.url + '#acceso=' + d.link.token)) || null;
    if (d.months && typeof d.months === 'object') s.months = d.months;
    if (typeof d.lastSync === 'string') s.lastSync = d.lastSync;
    return s;
  }
  const who = state => ({ name: (ROLES[state.me.role] || ROLES.owner).name, brand: state.me.brand });
  // Solo se acepta el servidor de Google: el acceso privado nunca se envía a otro sitio.
  function parseLink(text) {
    const m = /^(https:\/\/script\.google\.com\/macros\/s\/[\w-]+\/exec)#acceso=([a-f0-9]{64})$/.exec(String(text).trim());
    return m ? { url: m[1], token: m[2] } : null;
  }

  /* ---------- Respaldo ---------- */
  const backup = state => ({ format: 'SM3D-backup', version: 1, exportedAt: new Date().toISOString(), timezone: 'America/Hermosillo', records: state.records, confirmedMonths: state.months, config: state.config });
  function restore(state, data) {
    if (!data || data.format !== 'SM3D-backup' || !Array.isArray(data.records)) throw Error('Ese archivo no es un respaldo de la app.');
    for (const r of data.records) { const e = Ops.validate(r, true); if (e.length) throw Error('El respaldo trae un registro inválido: ' + e[0]); }
    const known = new Set(state.records.map(r => r.id));
    state.records = Ops.merge(state.records, data.records); // rechaza un mismo ID con datos distintos
    const added = data.records.filter(r => !known.has(r.id)).map(r => r.id);
    state.pending.push(...added);
    return added.length;
  }

  /* ---------- Sincronización ---------- */
  function applyServer(state, res) {
    const ctx = res.context || {}, server = Array.isArray(res.records) ? res.records : [];
    if (ROLES[ctx.role]) { state.me.role = ctx.role; if (ROLES[ctx.role].brand) state.me.brand = ROLES[ctx.role].brand; }
    const ids = new Set(server.map(r => r.id));
    state.pending = state.pending.filter(id => !ids.has(id));
    const pending = new Set(state.pending);
    state.records = [...server, ...state.records.filter(r => pending.has(r.id))];
    state.months = res.confirmedMonths || {};
    for (const brand of Object.keys(BRANDS)) {
      const mine = state.config[brand], theirs = res.config && res.config[brand];
      if (theirs && String(theirs.updatedAt) > mine.updatedAt) state.config[brand] = cleanConfig(brand, theirs);
      // Sin costos editados todavía: se toma el catálogo de filamentos declarado en el sistema anterior.
      else if (!mine.updatedAt && ctx.materials && Array.isArray(ctx.materials[brand]) && ctx.materials[brand].length) mine.materials = cleanConfig(brand, { materials: ctx.materials[brand] }).materials;
    }
    state.lastSync = new Date().toISOString();
  }
  // Sube lo pendiente y trae lo del servidor. api(body) debe lanzar un Error con .server=true cuando el servidor rechaza.
  // shortcut: cada sincronización trae todos los registros; pasar a "solo lo nuevo" si se superan ~5,000.
  async function sync(state, api, photos) {
    state.errors = {};
    const byId = new Map(state.records.map(r => [r.id, r]));
    let queue = state.pending.map(id => byId.get(id)).filter(Boolean);
    for (const r of [...queue]) { // la foto sube antes que su registro: en el servidor un registro ya no cambia
      if (!state.photos.includes(r.id)) continue;
      try { const data = await photos.get(r.id); if (data) r.receiptUrl = (await api({ action: 'photo', name: r.id, data })).url; }
      catch (e) { if (!e.server) throw e; state.errors[r.id] = e.message; queue = queue.filter(x => x !== r); }
    }
    const config = Object.fromEntries(Object.entries(state.config).filter(([, c]) => c.updatedAt));
    let last = null;
    const send = async batch => {
      last = await api({ action: 'sync', records: batch, config });
      const ids = batch.map(r => r.id);
      state.pending = state.pending.filter(id => !ids.includes(id));
      for (const id of ids) if (state.photos.includes(id)) { await photos.del(id); state.photos = state.photos.filter(x => x !== id); }
    };
    while (queue.length) {
      const batch = queue.splice(0, 20);
      try { await send(batch); }
      catch (e) {
        if (!e.server) throw e;
        // El servidor rechaza el lote completo: se reintenta uno por uno para que un registro malo no detenga a los demás.
        for (const r of batch) try { await send([r]); } catch (e2) { if (!e2.server) throw e2; state.errors[r.id] = e2.message; }
      }
    }
    applyServer(state, last || await api({ action: 'sync', records: [], config }));
  }

  return { ROLES, BRANDS, KINDS, uid, plain, cleanAmount, defaultConfig, cleanConfig, price, build, voidOf, parseQuick, monthOf, summary, newState, loadState, who, parseLink, backup, restore, applyServer, sync };
})();
if (typeof module !== 'undefined') module.exports = Core3D;
