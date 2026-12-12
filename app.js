/* Pantallas, almacenamiento y sincronización. La lógica vive en core.js. */
(() => {
  'use strict';
  const C = Core3D, Ops = Ops3D, KEY = 'taller3d.v1';
  const $ = (s, el = document) => el.querySelector(s);
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
  const dec = v => Number(String(v ?? '').trim().replace(',', '.'));
  const money = (minor, cur = 'MXN') => new Intl.NumberFormat('es-MX', { style: 'currency', currency: cur }).format(minor / 100);
  const pesos = n => money(Math.round(n * 100));
  const dur = m => (m >= 60 ? Math.floor(m / 60) + ' h ' : '') + (m % 60) + ' min';
  const dayLabel = d => new Date(d + 'T12:00:00').toLocaleDateString('es-MX', { day: 'numeric', month: 'short' });
  const monthLabel = m => new Date(m + '-15T12:00:00').toLocaleDateString('es-MX', { month: 'long', year: 'numeric' });

  let stored = null;
  try { stored = localStorage.getItem(KEY); } catch { /* almacenamiento bloqueado: se avisa al guardar */ }
  const state = C.loadState(stored);
  const ui = { tab: 'registrar', form: null, filter: 'all', search: '', all: true, month: Ops.today().slice(0, 7), open: '', calc: null, syncing: false, syncError: '' };
  const me = () => C.who(state), isOwner = () => state.me.role === 'owner', cfg = () => state.config[state.me.brand];
  const brandName = () => C.BRANDS[state.me.brand].name;
  const scope = () => (isOwner() && ui.all ? '' : state.me.brand);
  const visible = () => Ops.active(state.records).filter(r => C.KINDS[r.kind] && (!scope() || r.brand === scope()));

  /* ---------- Guardado en el equipo ---------- */
  // shortcut: todo el estado va en una clave de localStorage (~5 MB, miles de registros); pasar a IndexedDB si se acerca al límite.
  function save() {
    try { localStorage.setItem(KEY, JSON.stringify(state)); return true; }
    catch { toast('No se pudo guardar en este equipo. Descarga un respaldo en Ajustes.', true); return false; }
  }
  function add(...rs) { // todos o ninguno: una corrección (anulación + registro nuevo) nunca queda a medias
    state.records.push(...rs); state.pending.push(...rs.map(r => r.id));
    if (save()) return true;
    state.records.length -= rs.length; state.pending.length -= rs.length; return false;
  }
  // Lo guardado manda: la app instalada y una pestaña del navegador pueden estar abiertas a la vez en el mismo teléfono.
  // shortcut: si las dos sincronizan en el mismo instante gana la última en guardar; pasar a IndexedDB con transacciones si llega a pasar.
  function reload() {
    if (ui.syncing) return;
    try { const raw = localStorage.getItem(KEY); if (raw) Object.assign(state, C.loadState(raw)); } catch { /* almacenamiento bloqueado */ }
  }
  // Fotos pendientes de subir: van en IndexedDB porque no caben en localStorage.
  const photos = (() => {
    const open = () => new Promise((ok, no) => { const q = indexedDB.open('taller3d', 1); q.onupgradeneeded = () => q.result.createObjectStore('fotos'); q.onsuccess = () => ok(q.result); q.onerror = () => no(q.error); });
    const run = (mode, fn) => open().then(db => new Promise((ok, no) => { const q = fn(db.transaction('fotos', mode).objectStore('fotos')); q.onsuccess = () => ok(q.result); q.onerror = () => no(q.error); }));
    return { get: id => run('readonly', s => s.get(id)), put: (id, data) => run('readwrite', s => s.put(data, id)), del: id => run('readwrite', s => s.delete(id)) };
  })();
  async function shrink(file) { // 1280 px en JPEG: unos 200 KB por ticket
    const img = await createImageBitmap(file), k = Math.min(1, 1280 / Math.max(img.width, img.height)), cv = document.createElement('canvas');
    cv.width = Math.round(img.width * k); cv.height = Math.round(img.height * k);
    cv.getContext('2d').drawImage(img, 0, 0, cv.width, cv.height);
    return cv.toDataURL('image/jpeg', 0.8).split(',')[1];
  }
  function download(name, text, type) {
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type })); a.download = name; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 60000); // el iPhone tarda en abrir su hoja de guardar
  }
  let toastTimer;
  function toast(text, bad) {
    const el = $('#toast'); el.textContent = text; el.className = 'toast' + (bad ? ' bad' : ''); el.hidden = false;
    clearTimeout(toastTimer); toastTimer = setTimeout(() => { el.hidden = true; }, bad ? 6000 : 2200);
  }

  /* ---------- Sincronización con Google ---------- */
  async function api(body) {
    // Cuerpo de texto plano: Apps Script lo recibe sin la consulta previa de CORS.
    const res = await fetch(state.link.url, { method: 'POST', body: JSON.stringify({ token: state.link.token, ...body }) });
    let data;
    try { data = await res.json(); }
    catch { throw Object.assign(Error('Google respondió algo inesperado: falta instalar Movil.gs en el servidor o publicar su versión nueva.'), { show: true }); }
    if (!data.ok) throw Object.assign(Error(data.error || 'El servidor rechazó la solicitud.'), { server: true });
    return data;
  }
  async function sync(again) {
    reload();
    if (!state.link || ui.syncing) return;
    if (!navigator.onLine) { ui.syncError = 'Sin internet: se subirá después.'; renderTop(); return; }
    ui.syncing = true; ui.syncError = ''; renderTop();
    let res;
    try { res = await C.sync(state, api, photos); }
    catch (e) { ui.syncError = e.server || e.show ? e.message : 'Sin internet: se subirá después.'; }
    ui.syncing = false; save(); refresh();
    if (res && res.dropped) toast('Ese registro ya lo había borrado o cobrado otra persona.');
    // Lo anotado mientras subía lo anterior sale en una segunda vuelta (solo una, para no ciclar si Google falla).
    if (again !== false && !ui.syncError && state.pending.some(id => !state.errors[id])) sync(false);
  }
  // Tras sincronizar en segundo plano no se toca un formulario que se está llenando.
  function refresh() {
    renderTop();
    if (ui.tab === 'resumen') render();
    else if (ui.tab === 'historial' && $('#hist')) $('#hist').innerHTML = histList();
    else if (ui.tab === 'registrar' && $('#today')) $('#today').innerHTML = todayList();
  }

  /* ---------- Pantallas ---------- */
  function render() {
    document.documentElement.style.setProperty('--brand', C.BRANDS[state.me.brand].color);
    document.documentElement.classList.toggle('grande', C.big(state));
    $('meta[name="theme-color"]').content = C.big(state) ? '#FFFFFF' : '#0F151B'; // barra del teléfono del color del fondo
    renderTop();
    const tabs = $('#tabs'), main = $('#main');
    tabs.hidden = !state.me.role;
    if (!state.me.role) { main.innerHTML = viewWelcome(); return; }
    for (const b of tabs.children) b.setAttribute('aria-current', b.dataset.tab === ui.tab ? 'page' : 'false');
    main.innerHTML = { registrar: () => (ui.form ? viewForm() : viewHome()), calcular: viewCalc, historial: viewHistory, resumen: viewSummary, ajustes: viewSettings }[ui.tab]();
    if (ui.tab === 'calcular') updateCalc();
  }
  function renderTop() {
    $('#brandbar').innerHTML = isOwner()
      ? Object.entries(C.BRANDS).map(([id, b]) => `<button type="button" class="chip" data-brand="${id}" aria-pressed="${id === state.me.brand}">${b.name}</button>`).join('')
      : `<strong class="brandname">${state.me.role ? brandName() : 'Taller 3D'}</strong>`;
    const n = state.pending.length, el = $('#sync');
    const [cls, text] = !state.link ? ['', 'Solo aquí'] : ui.syncing ? ['busy', 'Sincronizando'] : n ? ['warn', n + ' por subir'] : ui.syncError ? ['warn', 'Sin conexión'] : ['ok', 'Al día'];
    el.className = 'sync ' + cls; el.textContent = text; el.hidden = !state.me.role;
    el.title = !state.link ? 'Los datos viven solo en este equipo. Toca para conectar con Google.' : ui.syncError || 'Toca para sincronizar';
  }
  const viewWelcome = () => `<section class="card welcome"><h1>Taller 3D</h1>
    <p>Anota ventas, compras, gastos e impresiones y calcula precios. Funciona sin internet.</p>
    <h2>¿Quién va a usar este equipo?</h2>
    ${Object.entries(C.ROLES).map(([id, r]) => `<button type="button" class="primary" data-role="${id}">${r.label}</button>`).join('')}</section>`;

  function item(r) {
    const k = C.KINDS[r.kind], pend = state.pending.includes(r.id), err = state.errors[r.id], open = ui.open === r.id;
    const amount = r.kind === 'production' ? `${r.units} pza${r.units === 1 ? '' : 's'}` : (r.kind === 'sale' ? '+' : '−') + money(r.amountMinor, r.currency);
    const when = r.date ? dayLabel(r.date) : state.months[r.id] ? monthLabel(state.months[r.id]) : 'Sin fecha';
    const meta = [when, isOwner() && C.BRANDS[r.brand].name, r.kind === 'production' && dur(r.printMinutes) + (r.grams ? ` · ${r.grams} g` : ''),
      r.payment === 'unpaid' && (r.kind === 'sale' ? 'por cobrar' : 'por pagar'), err ? '⚠ no se pudo subir' : pend && state.link && 'por subir'].filter(Boolean).join(' · ');
    return `<li class="item ${r.kind}"><button type="button" class="row" data-toggle="${esc(r.id)}" aria-expanded="${open}">
      <span class="ico" aria-hidden="true">${k.icon}</span><span class="what"><b>${esc(r.description)}</b><small>${esc(meta)}</small></span><span class="amt">${amount}</span></button>${open ? detail(r, err) : ''}</li>`;
  }
  function detail(r, err) {
    const rows = [['Registró', r.operator], r.channel && ['Canal', r.channel], r.category && ['Tipo', r.category], r.kind === 'production' && ['Impresora', r.printer],
      Ops.materialText(r) && ['Filamento', Ops.materialText(r)], r.failed && ['Fallidas', r.failed], r.laborMinutes && ['Trabajo manual', dur(r.laborMinutes)],
      r.note && ['Nota', r.note], err && ['No se pudo subir', err]].filter(Boolean);
    const id = esc(r.id);
    return `<div class="detail"><dl>${rows.map(([a, b]) => `<dt>${a}</dt><dd>${esc(b)}</dd>`).join('')}</dl>
      ${state.photos.includes(r.id) ? `<button type="button" class="ghost" data-photo="${id}">Ver foto</button>` : ''}
      ${r.receiptUrl ? `<p><a href="${esc(r.receiptUrl)}" target="_blank" rel="noopener">Ver comprobante en Drive</a></p>` : ''}
      <div class="actions">${r.payment === 'unpaid' ? `<button type="button" class="ghost" data-paid="${id}">${r.kind === 'sale' ? 'Ya me pagaron' : 'Ya lo pagué'}</button>` : ''}
      <button type="button" class="danger" data-del="${id}">Borrar</button></div></div>`;
  }
  const todayList = () => Ops.active(state.records).filter(r => C.KINDS[r.kind] && r.brand === state.me.brand && r.date === Ops.today()).reverse().map(item).join('')
    || '<li class="empty">Todavía no hay nada anotado hoy.</li>';
  // navigator.standalone solo existe en iPhone y iPad: false = abierta en Safari, que borra lo guardado de sitios que no se usan.
  const viewHome = () => `${navigator.standalone === false ? '<p class="error">Para no perder lo anotado: toca Compartir y luego «Agregar a inicio», y usa la app desde ese ícono.</p>' : ''}<form class="quick" data-form="quick">
      <input name="q" aria-label="Escribe lo que pasó" placeholder="Escribe: vendí 350 un llavero" autocomplete="off" enterkeyhint="go">
      <button aria-label="Anotar">➜</button></form>
    <p class="hint" id="quick-hint">Escríbelo o díctalo. También: «compré filamento rosa en 298» · «imprimí 4 llaveros 2h 45g»</p>
    <div class="tiles">${Object.entries(C.KINDS).map(([k, v]) => `<button type="button" data-open="${k}"><span aria-hidden="true">${v.icon}</span>${v.verb}</button>`).join('')}</div>
    <h2>Hoy en ${brandName()}</h2><ul class="list" id="today">${todayList()}</ul>`;

  const matRow = (m = {}) => `<div class="mat"><select name="mat" aria-label="Filamento">${cfg().materials.map(x => `<option value="${esc(x.name)}"${x.name === m.name ? ' selected' : ''}>${esc(x.name)}</option>`).join('')}</select>
    <input name="grams" inputmode="decimal" placeholder="gramos" aria-label="Gramos" value="${esc(m.grams || '')}"><button type="button" data-delmat aria-label="Quitar este color">✕</button></div>`;
  const matBlock = rows => `<fieldset><legend>Filamento de toda la impresión</legend><div class="mats">${(rows && rows.length ? rows : [{}]).map(matRow).join('')}</div>
    <button type="button" class="ghost" data-addmat>+ Otro color</button></fieldset>`;

  function viewForm() {
    const { kind, f = {} } = ui.form, k = C.KINDS[kind], today = Ops.today(), v = x => esc(f[x] ?? '');
    const photo = label => `<label>${label} (opcional)<input type="file" name="photo" accept="image/*"></label>`;
    const main = kind === 'production' ? `
      <div class="two"><label>Piezas buenas<input name="units" inputmode="numeric" value="${esc(f.units ?? 1)}"></label><label>Fallidas<input name="failed" inputmode="numeric" value="${esc(f.failed ?? 0)}"></label></div>
      <div class="two"><label>Horas<input name="hours" inputmode="numeric" placeholder="0" value="${v('hours')}"></label><label>Minutos<input name="minutes" inputmode="numeric" placeholder="0" value="${v('minutes')}"></label></div>
      ${matBlock(f.materials)}` : `
      <label>Total<span class="money"><i>$</i><input name="amount" inputmode="decimal" placeholder="0.00" value="${v('amount')}" autocomplete="off">
        <select name="currency" aria-label="Moneda"><option>MXN</option><option${f.currency === 'USD' ? ' selected' : ''}>USD</option></select></span></label>
      <label class="check"><input type="checkbox" name="unpaid"${f.unpaid ? ' checked' : ''}>${kind === 'sale' ? 'Todavía no me pagan' : 'Todavía no lo pago'}</label>
      ${kind === 'purchase' ? `<label class="check"><input type="checkbox" name="isFilament" data-show="#roll">Es filamento: guardar su precio para la calculadora</label>
        <label id="roll" hidden>¿Cuántos gramos trae?<input name="rollGrams" inputmode="numeric" placeholder="1000"><small>Con el nombre de arriba queda como material de ${brandName()}.</small></label>` : ''}
      ${kind === 'sale' ? '' : photo('Foto del ticket')}`;
    const more = kind === 'sale' ? `<label>¿Por dónde vendiste?<select name="channel">${['', 'En persona', 'WhatsApp', 'Instagram', 'Facebook', 'Mercado Libre', 'Shopify', 'Amazon', 'Otro'].map(c => `<option value="${c}">${c || 'Sin especificar'}</option>`).join('')}</select></label>${photo('Foto')}`
      : kind === 'production' ? `<label>Trabajo manual (minutos)<input name="laborMinutes" inputmode="numeric" placeholder="0"></label>
        <label>Impresora<input name="printer" maxlength="100" value="${v('printer') || esc(cfg().printers[0].name)}"></label>${photo('Foto de la pieza')}` : '';
    return `<form class="card" data-form="entry" novalidate>
      <button type="button" class="back" data-back>← Volver</button>
      <h1><span aria-hidden="true">${k.icon}</span> ${k.verb} · ${brandName()}</h1>
      <label>${k.ask}<input name="description" maxlength="160" placeholder="${k.eg}" value="${v('description')}" autocomplete="off"></label>${main}
      <details><summary>Fecha, nota y más</summary>
        <label>Fecha<input type="date" name="date" value="${v('date') || today}" max="${today}"></label>${more}
        <label>Nota<textarea name="note" maxlength="1000"></textarea></label></details>
      <p class="error" role="alert"></p><button class="primary">Guardar</button></form>`;
  }

  function viewCalc() {
    const c = ui.calc || { rows: [{}], quantity: 1, margin: cfg().margin, round: 1 }, v = k => esc(c[k] || '');
    const printers = cfg().printers;
    return `<form class="card" data-form="calc"><h1>Calculadora de filamento</h1>
      <p class="hint">Copia los gramos y el tiempo que marca tu laminador para toda la placa y te dice en cuánto vender cada pieza.</p>${matBlock(c.rows)}
      ${printers.length > 1 ? `<label>Impresora<select name="printer">${printers.map(p => `<option${p.name === c.printer ? ' selected' : ''}>${esc(p.name)}</option>`).join('')}</select></label>` : ''}
      <div class="three"><label>Horas<input name="hours" inputmode="numeric" placeholder="0" value="${v('hours')}"></label><label>Minutos<input name="minutes" inputmode="numeric" placeholder="0" value="${v('minutes')}"></label>
        <label>Piezas<input name="quantity" inputmode="numeric" value="${esc(c.quantity || 1)}"></label></div>
      <label>Ganancia que quieres (% del precio)<input name="margin" inputmode="decimal" value="${esc(c.margin ?? cfg().margin)}"></label>
      <details><summary>Envío, trabajo manual y redondeo</summary>
        <label>Trabajo manual (minutos)<input name="laborMinutes" inputmode="numeric" placeholder="0" value="${v('laborMinutes')}"><small>Tu hora de trabajo vale ${pesos(cfg().laborRate)} (se cambia en Ajustes).</small></label>
        <div class="two"><label>Envío que pagas ($)<input name="shipping" inputmode="decimal" placeholder="0" value="${v('shipping')}"></label><label>Otros gastos ($)<input name="other" inputmode="decimal" placeholder="0" value="${v('other')}"></label></div>
        <label>Redondear el precio a<select name="round">${[[1, '$1'], [5, '$5'], [10, '$10'], [0, 'Centavos (sin redondear)']].map(([n, t]) => `<option value="${n}"${n === c.round ? ' selected' : ''}>${t}</option>`).join('')}</select></label></details>
      <div id="calc-out" class="result" aria-live="polite"></div>
      <div class="actions"><button type="button" class="primary" data-calcsave>Anotar esta impresión</button><button type="button" class="ghost" data-tab="ajustes">Mis costos</button></div></form>`;
  }
  function updateCalc() {
    const form = $('[data-form="calc"]'); if (!form) return;
    const fd = new FormData(form), n = k => dec(fd.get(k)) || 0, grams = fd.getAll('grams'), out = $('#calc-out');
    const c = ui.calc = { rows: fd.getAll('mat').map((name, i) => ({ name, grams: dec(grams[i]) || 0 })), printer: fd.get('printer') || '', hours: n('hours'), minutes: n('minutes'), quantity: n('quantity'),
      margin: n('margin'), laborMinutes: n('laborMinutes'), shipping: n('shipping'), other: n('other'), round: n('round') };
    const q = C.price(c, cfg()), wasOpen = $('details', out)?.open; // sin comisión: es lo que cuesta hacerla
    if (!q.ok) { out.innerHTML = `<p class="hint">${esc(q.errors[0])}</p>`; return; }
    const p = q.parts, line = (label, value) => (value ? `<div class="kv"><span>${label}</span><b>${pesos(value)}</b></div>` : '');
    const channel = ch => {
      const x = C.price(c, cfg(), ch), fee = x.ok && [ch.percent && ch.percent + ' %', x.parts.fixed && pesos(x.parts.fixed / c.quantity)].filter(Boolean).join(' + '); // cuota real por pieza (Mercado Libre la cambia según el precio)
      return `<div class="ch"><span>${esc(ch.name)}<small>${x.ok ? `Ganas ${pesos(x.contribution)}${fee ? ' · te cobran ' + fee : ''} · no bajes de ${pesos(Math.ceil(x.breakEven))}${c.quantity > 1 ? ` · las ${c.quantity}: ${pesos(x.total)}` : ''}` : esc(x.errors[0])}</small></span>${x.ok ? `<strong>${pesos(x.price)}</strong>` : ''}</div>`;
    };
    out.innerHTML = `<small>Precio por pieza según dónde vendas</small>${cfg().channels.map(channel).join('')}
      <div class="kv"><span>Te cuesta hacerla</span><b>${pesos(q.unitCost)}</b></div>
      <details${wasOpen ? ' open' : ''}><summary>¿De dónde sale el costo?</summary>
        ${line(`Filamento (${Math.round(q.grams * 100) / 100} g)`, p.material)}${line('Desgaste de la impresora', p.machine)}${line('Luz', p.electricity)}${line('Trabajo manual', p.labor)}
        ${line('Reserva por fallas', p.reserve)}${line('Empaque', p.packaging)}${line('Envío', p.shipping)}${line('Otros gastos', p.other)}
        <div class="kv"><span>Costo de toda la impresión</span><b>${pesos(q.totalCost)}</b></div></details>
      <p class="hint">Impresoras, luz y comisiones se cambian en «Mis costos».</p>`;
  }

  const allChip = () => (isOwner() ? `<div class="chips"><button type="button" class="chip" data-all="1" aria-pressed="${ui.all}">Las tres marcas</button><button type="button" class="chip" data-all="0" aria-pressed="${!ui.all}">Solo ${brandName()}</button></div>` : '');
  function histList() {
    const q = C.plain(ui.search.trim());
    const list = visible().filter(r => (ui.filter === 'all' || r.kind === ui.filter) && (!q || C.plain([r.description, r.note, r.category, r.channel, Ops.materialText(r)].join(' ')).includes(q)))
      .sort((a, b) => (b.date || '').localeCompare(a.date || '') || b.createdAt.localeCompare(a.createdAt));
    // shortcut: muestra los 300 más recientes; paginar cuando haga falta ver más atrás.
    return list.slice(0, 300).map(item).join('') || '<li class="empty">No hay registros.</li>';
  }
  const viewHistory = () => `${allChip()}<input type="search" id="search" aria-label="Buscar" placeholder="Buscar por nombre, nota o color" value="${esc(ui.search)}">
    <div class="chips" style="margin-top:10px">${[['all', 'Todo'], ...Object.entries(C.KINDS).map(([k, v]) => [k, v.plural])].map(([k, t]) => `<button type="button" class="chip" data-filter="${k}" aria-pressed="${ui.filter === k}">${t}</button>`).join('')}</div>
    <ul class="list" id="hist">${histList()}</ul>`;

  function viewSummary() {
    const s = C.summary(state.records, state.months, ui.month, scope());
    const stat = (label, value, cls = '') => `<div class="stat ${cls}"><small>${label}</small><b>${value}</b></div>`;
    const usd = Object.entries({ sales: 'ventas', purchases: 'compras', expenses: 'gastos' }).filter(([k]) => s.usd[k]).map(([k, t]) => `${t} ${money(s.usd[k], 'USD')}`).join(' · ');
    const perBrand = scope() ? '' : `<h2>Por marca</h2><div class="scroll"><table><thead><tr><th>Marca</th><th>Ventas</th><th>Salidas</th><th>Balance</th></tr></thead><tbody>${Object.entries(C.BRANDS).map(([id, b]) => {
      const x = C.summary(state.records, state.months, ui.month, id);
      return `<tr><td>${b.name}</td><td>${money(x.sales)}</td><td>${money(x.purchases + x.expenses)}</td><td>${money(x.balance)}</td></tr>`;
    }).join('')}</tbody></table></div>`;
    return `${allChip()}<div class="monthbar"><button type="button" data-month="-1" aria-label="Mes anterior">‹</button><b>${monthLabel(ui.month)}</b><button type="button" data-month="1" aria-label="Mes siguiente">›</button></div>
      <div class="stats">${stat('Ventas', money(s.sales))}${stat('Compras', money(s.purchases))}${stat('Gastos', money(s.expenses))}${stat('Balance', money(s.balance), s.balance < 0 ? 'neg' : 'pos')}</div>
      <p class="hint">Balance = ventas − compras − gastos del mes.${s.unpaidSales ? ` De las ventas, ${money(s.unpaidSales)} siguen por cobrar.` : ''}${usd ? ` Aparte, en dólares: ${usd}.` : ''}</p>
      <h2>Impresión</h2><div class="stats">${stat('Piezas buenas', s.units)}${stat('Fallidas', s.failed)}${stat('Tiempo', dur(s.printMinutes))}${stat('Filamento', s.grams + ' g')}</div>
      ${perBrand}<p style="margin-top:14px"><button type="button" class="ghost" data-csv>Descargar el mes en Excel (CSV)</button></p>`;
  }

  function viewSettings() {
    const c = cfg(), field = (name, label, value, help = '') => `<label>${label}<input name="${name}" inputmode="decimal" value="${esc(value)}">${help ? `<small>${help}</small>` : ''}</label>`;
    const link = state.link
      ? `<p>Conectado como <b>${C.ROLES[state.me.role].name}</b>. ${state.lastSync ? 'Última sincronización: ' + new Date(state.lastSync).toLocaleString('es-MX', { dateStyle: 'medium', timeStyle: 'short' }) : 'Aún sin sincronizar'}
          ${state.pending.length ? `Faltan ${state.pending.length} por subir.` : ''}</p><p class="error">${esc(ui.syncError)}</p>
        <div class="actions"><button type="button" class="primary" data-sync>Sincronizar ahora</button><button type="button" class="ghost" data-unlink>Desconectar</button></div>`
      : `<p>Ahora los datos viven solo en este equipo. Pega tu enlace privado para compartirlos entre teléfonos y respaldarlos en Google.</p>
        <form data-form="link"><label>Tu enlace privado<input name="link" placeholder="https://script.google.com/…/exec#acceso=…" autocomplete="off" autocapitalize="off"></label>
        <p class="error" role="alert"></p><button class="primary">Conectar</button></form>
        <label style="margin-top:14px">¿Quién usa este equipo?<select id="role">${Object.entries(C.ROLES).map(([id, r]) => `<option value="${id}"${id === state.me.role ? ' selected' : ''}>${r.label}</option>`).join('')}</select></label>`;
    const failed = state.records.filter(r => state.errors[r.id] && C.KINDS[r.kind]); // de cualquier marca: si no, nadie los vería
    return `<section class="card"><h1>Conexión</h1>${link}</section>
      ${failed.length ? `<section class="card"><h1>No se pudieron subir</h1><p class="hint">Google no aceptó estos registros. Toca uno para ver por qué; bórralo y anótalo de nuevo.</p><ul class="list">${failed.map(item).join('')}</ul></section>` : ''}
      <section class="card"><h1>Pantalla</h1><label class="check"><input type="checkbox" id="big"${C.big(state) ? ' checked' : ''}>Letras grandes y fondo blanco</label></section>
      <form class="card cost" data-form="costs"><h1>Costos de ${brandName()}</h1>
        <p class="hint">Con esto calcula la calculadora. Son valores de arranque: pon los tuyos.</p>
        <div class="two">${field('electricity', 'Luz ($ por kWh)', c.electricity, 'Viene en tu recibo')}${field('laborRate', 'Tu hora ($)', c.laborRate, 'Trabajo manual')}</div>
        <div class="two">${field('risk', 'Fallas (%)', c.risk, 'Colchón por piezas malas')}${field('pack', 'Empaque ($)', c.pack, 'Por pieza')}</div>
        ${field('margin', 'Ganancia habitual (%)', c.margin)}
        <fieldset><legend>Impresoras</legend><p class="hint">Consumo promedio al imprimir y desgaste por hora (precio de la impresora ÷ 3,000 horas).</p>
          <div class="mats">${c.printers.map(printerRow).join('')}</div><button type="button" class="ghost" data-addrow="printer">+ Agregar impresora</button></fieldset>
        <fieldset><legend>Dónde vendes y cuánto te cobran</legend><p class="hint">Comisión sobre el precio y cuota fija por pieza vendida. En Mercado Libre el fijo es el envío que te cobran desde $299; en precios menores la app usa su tabla ($26 a $42). Revísalas con las de tu cuenta.</p>
          <div class="mats">${c.channels.map(channelRow).join('')}</div><button type="button" class="ghost" data-addrow="channel">+ Agregar canal</button></fieldset>
        <fieldset><legend>Filamentos y su precio por kilo</legend><div class="mats">${c.materials.map(costRow).join('')}</div><button type="button" class="ghost" data-addcost>+ Agregar filamento</button></fieldset>
        <button class="primary">Guardar costos</button></form>
      <section class="card"><h1>Respaldo</h1><p class="hint">Guarda una copia de todo en un archivo, o recupera una copia anterior.</p>
        <div class="actions"><button type="button" class="ghost" data-backup>Descargar</button><label class="ghost">Restaurar<input type="file" id="restore" accept=".json,application/json" hidden></label></div></section>
      <p class="hint">Para tenerla como app en el teléfono: abre el menú del navegador y elige «Agregar a pantalla de inicio».</p>`;
  }
  const costRow = (m = {}) => `<div class="mat"><input name="mname" maxlength="100" placeholder="Rosa SUNLU PLA+" aria-label="Nombre del filamento" value="${esc(m.name || '')}">
    <input name="mcost" inputmode="decimal" placeholder="$ por kg" aria-label="Precio por kilo" value="${esc(m.cost || '')}"><button type="button" data-delmat aria-label="Quitar filamento">✕</button></div>`;
  // Renglón de Ajustes con nombre y dos números (impresoras y canales de venta).
  const trioRow = (prefix, what, a, b) => (x = {}) => `<div class="mat trio"><input name="${prefix}name" maxlength="100" placeholder="${what}" aria-label="${what}" value="${esc(x.name || '')}">
    <label>${a[1]}<input name="${prefix}${a[0]}" inputmode="decimal" placeholder="0" value="${esc(x[a[0]] ?? '')}"></label><label>${b[1]}<input name="${prefix}${b[0]}" inputmode="decimal" placeholder="0" value="${esc(x[b[0]] ?? '')}"></label>
    <button type="button" data-delmat aria-label="Quitar ${what.toLowerCase()}">✕</button></div>`;
  const printerRow = trioRow('p', 'Impresora', ['watts', 'Watts'], ['machine', 'Desgaste $/h']);
  const channelRow = trioRow('c', 'Canal de venta', ['percent', 'Comisión %'], ['fixed', 'Fijo $']);

  /* ---------- Acciones ---------- */
  function quick(form) {
    const p = C.parseQuick(form.q.value), hint = $('#quick-hint');
    if (!p) { hint.textContent = 'No entendí. Empieza con vendí, compré, gasté o imprimí; o toca un botón.'; hint.className = 'error'; return; }
    if (p.kind === 'production' && p.fields.grams) p.fields.materials = [{ name: cfg().materials[0].name, grams: p.fields.grams }];
    ui.form = { kind: p.kind, f: p.fields }; render();
  }
  let saving = false;
  async function saveEntry(form) {
    if (saving) return;
    const fd = new FormData(form), kind = ui.form.kind, f = Object.fromEntries(fd), err = $('.error', form);
    f.unpaid = fd.has('unpaid'); f.category = fd.has('isFilament') ? 'Filamento' : '';
    if (kind === 'production') { const g = fd.getAll('grams'); f.materials = fd.getAll('mat').map((name, i) => ({ name, grams: dec(g[i]) })); }
    const r = C.build(kind, f, me()), errors = Ops.validate(r), file = fd.get('photo');
    if (r.date > Ops.today()) errors.push('La fecha no puede ser futura.');
    if (errors.length) { err.textContent = errors.join(' '); err.scrollIntoView({ block: 'center' }); return; }
    saving = true;
    try {
      if (file && file.size) { await photos.put(r.id, await shrink(file)); state.photos.push(r.id); }
    } catch { err.textContent = 'No se pudo guardar la foto. Quítala o intenta con otra.'; saving = false; return; }
    saving = false;
    if (!add(r)) return;
    const roll = dec(fd.get('rollGrams')), c = cfg();
    if (fd.has('isFilament') && roll > 0 && r.currency === 'MXN') { // precio por kilo para la calculadora
      const cost = Math.round(r.amountMinor * 1000 / roll) / 100, hit = c.materials.find(m => C.plain(m.name) === C.plain(r.description));
      if (hit) hit.cost = cost; else if (c.materials.length < 60) c.materials.push({ name: r.description.slice(0, 100), cost });
      c.updatedAt = new Date().toISOString(); ui.calc = null; save();
    }
    ui.form = null; render(); toast('Guardado ✓'); sync();
  }
  function saveCosts(form) {
    const fd = new FormData(form), n = k => dec(fd.get(k)), costs = fd.getAll('mcost'), brand = state.me.brand;
    const trio = (prefix, a, b) => fd.getAll(prefix + 'name').map((name, i) => ({ name, [a]: dec(fd.getAll(prefix + a)[i]), [b]: dec(fd.getAll(prefix + b)[i]) }));
    state.config[brand] = C.cleanConfig(brand, {
      electricity: n('electricity'), laborRate: n('laborRate'), risk: n('risk'), pack: n('pack'), margin: n('margin'),
      printers: trio('p', 'watts', 'machine'), channels: trio('c', 'percent', 'fixed'),
      materials: fd.getAll('mname').map((name, i) => ({ name, cost: dec(costs[i]) })), updatedAt: new Date().toISOString(),
    });
    ui.calc = null;
    if (save()) toast('Costos guardados ✓');
    render(); sync();
  }
  async function connect(form) {
    const link = C.parseLink(form.link.value), err = $('.error', form);
    if (!link) { err.textContent = 'Ese no es tu enlace privado. Cópialo completo: termina en #acceso= y muchas letras.'; return; }
    err.textContent = 'Conectando…'; state.link = link; save();
    await sync();
    if (ui.syncError && !state.lastSync) { state.link = null; save(); renderTop(); err.textContent = ui.syncError; return; } // no se queda un enlace que nunca funcionó
    render(); toast('Conectado ✓');
  }
  // Seguro que no llegó a Google: sin conexión configurada, o Google lo rechazó. Un «por subir» pudo llegar aunque la respuesta se perdiera.
  const onlyHere = id => state.pending.includes(id) && (!state.link || state.errors[id]);
  function remove(id) {
    const r = state.records.find(x => x.id === id);
    if (!r || !confirm(`¿Borrar «${r.description}»?`)) return;
    if (onlyHere(id)) { // se quita y ya
      state.records = state.records.filter(x => x !== r); state.pending = state.pending.filter(x => x !== id);
      if (state.photos.includes(id)) { state.photos = state.photos.filter(x => x !== id); photos.del(id).catch(() => {}); }
      save();
    } else if (!add(C.voidOf(r, me()))) return; // ya está en Google: se anula y el original queda como evidencia
    ui.open = ''; render(); toast('Borrado'); sync();
  }
  function markPaid(id) {
    const r = state.records.find(x => x.id === id); if (!r) return;
    if (onlyHere(id)) { r.payment = 'paid'; save(); } // se corrige directo
    else { // en Google un registro no cambia: se anula y se vuelve a anotar como pagado
      const v = C.voidOf(r, me(), 'Se pagó: lo reemplaza el registro pagado'), paid = { ...r, id: C.uid(), payment: 'paid', operator: me().name, createdAt: new Date().toISOString() };
      state.after[paid.id] = v.id; // si otra persona ya lo anuló, el pagado tampoco sube: no se duplica la venta
      if (!add(v, paid)) { delete state.after[paid.id]; return; }
    }
    ui.open = ''; render(); toast('Marcado como pagado ✓'); sync();
  }
  async function restoreFile(file) {
    if (!file) return;
    try { const n = C.restore(state, JSON.parse(await file.text())); save(); render(); toast(n ? `Se recuperaron ${n} registros ✓` : 'Ese respaldo ya estaba completo aquí'); sync(); }
    catch (e) { toast(e instanceof SyntaxError ? 'Ese archivo no es un respaldo de la app.' : e.message, true); }
  }

  document.addEventListener('click', e => {
    const t = e.target.closest('button'); if (!t) return;
    const d = t.dataset;
    if (d.tab) { ui.tab = d.tab; ui.form = null; ui.open = ''; render(); scrollTo(0, 0); }
    else if (d.brand) { state.me.brand = d.brand; ui.all = false; ui.calc = null; ui.form = null; save(); render(); }
    else if (d.role) { state.me.role = d.role; state.me.brand = C.ROLES[d.role].brand || 'yossd'; save(); render(); }
    else if (d.open) { ui.form = { kind: d.open }; render(); scrollTo(0, 0); }
    else if ('back' in d) { ui.form = null; render(); }
    else if ('addmat' in d) { t.previousElementSibling.insertAdjacentHTML('beforeend', matRow()); }
    else if ('addcost' in d) { t.previousElementSibling.insertAdjacentHTML('beforeend', costRow()); }
    else if (d.addrow) { t.previousElementSibling.insertAdjacentHTML('beforeend', { printer: printerRow, channel: channelRow }[d.addrow]()); }
    else if ('delmat' in d) { const row = t.closest('.mat'); if (row.parentElement.children.length > 1) row.remove(); else for (const i of row.querySelectorAll('input')) i.value = ''; updateCalc(); }
    else if ('calcsave' in d) { const c = ui.calc || {}, total = C.minutesOf(c.hours, c.minutes);
      ui.form = { kind: 'production', f: { units: c.quantity || 1, printer: c.printer, hours: Math.floor(total / 60) || '', minutes: total % 60 || '', materials: (c.rows || []).filter(r => r.grams > 0) } }; ui.tab = 'registrar'; render(); scrollTo(0, 0); }
    else if (d.toggle) { ui.open = ui.open === d.toggle ? '' : d.toggle; if (ui.tab === 'ajustes') render(); else refresh(); }
    else if (d.photo) photos.get(d.photo).then(data => { if (data) t.outerHTML = `<img alt="Foto guardada" src="data:image/jpeg;base64,${data}">`; });
    else if (d.paid) markPaid(d.paid);
    else if (d.del) remove(d.del);
    else if (d.filter) { ui.filter = d.filter; render(); }
    else if (d.all) { ui.all = d.all === '1'; render(); }
    else if (d.month) { const m = new Date(ui.month + '-15T12:00:00Z'); m.setUTCMonth(m.getUTCMonth() + Number(d.month)); ui.month = m.toISOString().slice(0, 7); render(); }
    else if ('csv' in d) download(`taller3d_${scope() || 'tres-marcas'}_${ui.month}.csv`, Ops.csv(visible().filter(r => C.monthOf(r, state.months) === ui.month)), 'text/csv');
    else if ('backup' in d) download(`taller3d_respaldo_${Ops.today()}.json`, JSON.stringify(C.backup(state), null, 1), 'application/json');
    else if ('sync' in d) sync().then(render);
    else if ('unlink' in d) { if (confirm('¿Desconectar de Google? Los datos se quedan en este equipo.')) { state.link = null; state.lastSync = ''; ui.syncError = ''; save(); render(); } }
    else if (t.id === 'sync') { if (state.link) sync(); else { ui.tab = 'ajustes'; ui.form = null; render(); } }
  });
  document.addEventListener('submit', e => {
    e.preventDefault();
    ({ quick, entry: saveEntry, costs: saveCosts, link: connect })[e.target.dataset.form]?.(e.target);
  });
  document.addEventListener('input', e => {
    const t = e.target;
    if (t.closest('[data-form="calc"]')) updateCalc();
    else if (t.id === 'search') { ui.search = t.value; $('#hist').innerHTML = histList(); }
    else if (t.dataset.show) $(t.dataset.show).hidden = !t.checked;
  });
  document.addEventListener('change', e => {
    if (e.target.id === 'restore') restoreFile(e.target.files[0]);
    else if (e.target.id === 'big') { state.me.big = e.target.checked; save(); render(); }
    else if (e.target.id === 'role') { state.me.role = e.target.value; state.me.brand = C.ROLES[e.target.value].brand || state.me.brand; save(); render(); }
  });
  addEventListener('online', sync);
  addEventListener('storage', e => { if (e.key === KEY) { reload(); refresh(); } }); // otra pestaña guardó
  document.addEventListener('visibilitychange', () => { if (!document.hidden) { reload(); refresh(); sync(); } });
  if ('serviceWorker' in navigator && location.protocol !== 'file:') navigator.serviceWorker.register('sw.js').catch(() => {});
  navigator.storage?.persist?.().catch(() => {}); // pide al navegador no borrar lo guardado cuando falte espacio

  render(); sync();
})();
