// Componentes compartidos: buscador de productos, escáner, ficha de producto y cantidad.
import { state, saveProduct, findProductByBarcode, toggleFav, invFor } from '../store.js';
import { categoryOf, ZONES } from '../rules.js';
import { lookupBarcode, searchByName } from '../off.js';
import { searchFoods } from '../foods.js';
import { readLabel, aiErrorText } from '../ai.js';
import { startScanner } from '../scanner.js';
import { macrosFor } from '../calc.js';
import { UNITS, unitsFor, toBase, qtyLabel, parseQty, qtyInputText } from '../units.js';
import { esc, $, $$, sheet, toast, fmt, macroLine } from '../ui.js';

const norm = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');

export function productRow(p, extra = '') {
  return `<button class="row" data-pid="${esc(p.id)}">
    <div class="row-main"><div class="row-title">${esc(p.name)}${p.fav ? ' <span class="star">★</span>' : ''}</div>
    <div class="row-sub">${esc(p.brand || '')}${p.brand ? ' · ' : ''}${fmt(p.per100.kcal)} kcal · P ${fmt(p.per100.p, 1)} / 100 g</div></div>${extra}</button>`;
}

function offRow(p, i) {
  return `<button class="row" data-off="${i}">
    <div class="row-main"><div class="row-title">${esc(p.name)}</div>
    <div class="row-sub">${esc(p.brand || '')}${p.brand ? ' · ' : ''}${p.complete ? `${fmt(p.per100.kcal)} kcal · P ${fmt(p.per100.p, 1)} / 100 g` : 'toca para ver sus datos'}</div></div>
    <span class="badge">OFF</span></button>`;
}

// Buscador: productos propios + Open Food Facts + escanear + crear manual.
// onPick(producto guardado)
export function pickProduct(onPick, title = 'Elegir producto', initial = '', withOff = false) {
  sheet(title, (body, close) => {
    body.innerHTML = `
      <div class="search-bar">
        <input type="search" placeholder="Pollo, plátano, yogur griego…" autocomplete="off" class="input" id="pp-q" value="${esc(initial)}">
        <button class="btn icon" id="pp-scan" aria-label="Escanear">▥</button>
      </div>
      <div id="pp-list" class="list"></div>
      <div id="pp-foods"></div>
      <div id="pp-off"></div>
      <button class="btn ghost full" id="pp-new">+ Crear producto a mano</button>`;
    const q = $('#pp-q', body);
    const list = $('#pp-list', body);
    const offBox = $('#pp-off', body);
    const foodsBox = $('#pp-foods', body);
    let foods = [];
    let offResults = [];

    const renderLocal = () => {
      const t = norm(q.value);
      let items = [...state.products.values()];
      if (t) items = items.filter((p) => norm(p.name + ' ' + (p.brand || '')).includes(t));
      items.sort((a, b) => (b.fav ? 1 : 0) - (a.fav ? 1 : 0) || (b.lastUsed || 0) - (a.lastUsed || 0));
      if (t) items = items.slice(0, 15);
      list.innerHTML = items.length
        ? `${t ? '<h3 class="sec">Tus productos</h3>' : ''}${items.slice(0, 40).map((p) => productRow(p)).join('')}`
        : `<p class="muted pad">${t ? 'No tienes ningún producto guardado con ese nombre.' : 'Escribe el nombre de un alimento o un producto de supermercado.'}</p>`;
      // alimentos básicos (sin los que ya tienes guardados)
      const saved = new Set([...state.products.values()].map((p) => p.genericId).filter(Boolean));
      foods = t ? searchFoods(q.value).filter((f) => !saved.has(f.id)) : [];
      foodsBox.innerHTML = foods.length
        ? `<h3 class="sec">Alimentos básicos</h3><div class="list">${foods.map((f, i) => `<button class="row" data-food="${i}"><div class="row-main"><div class="row-title">${esc(f.name)}</div>
            <div class="row-sub">${fmt(f.per100.kcal)} kcal · P ${fmt(f.per100.p, 1)} · C ${fmt(f.per100.c, 1)} · G ${fmt(f.per100.f, 1)} / 100 ${f.liquid ? 'ml' : 'g'}</div></div><span class="badge">Básico</span></button>`).join('')}</div>`
        : '';
    };
    // Open Food Facts solo cuando lo pides con el botón (o con Intro).
    let offOn = withOff;
    const offButton = () => {
      const t = q.value.trim();
      offBox.innerHTML = t.length >= 2 ? `<button class="btn full off-btn" id="pp-offgo">Buscar «${esc(t)}» en Open Food Facts</button>
        <p class="muted small center">Productos de supermercado de la base de datos abierta.</p>` : '';
    };
    const searchOff = async () => {
      const t = q.value.trim();
      if (t.length < 2) { offBox.innerHTML = ''; return; }
      offOn = true;
      offBox.innerHTML = `<p class="muted pad">Buscando productos de supermercado…</p>`;
      try {
        offResults = await searchByName(t);
        offBox.innerHTML = offResults.length
          ? `<h3 class="sec">Productos de supermercado (Open Food Facts)</h3><div class="list">${offResults.map(offRow).join('')}</div>`
          : `<p class="muted pad">No hay productos de supermercado con ese nombre. Prueba con otras palabras o la marca.</p>`;
      } catch (err) {
        if (err && err.aborted) return; // se ha escrito otra cosa: manda la búsqueda nueva
        if (q.value.trim() !== t) return;
        offBox.innerHTML = `<div class="muted pad">Open Food Facts no responde ahora mismo (tiene un límite de búsquedas por minuto).
          <button class="link" id="pp-retry">Reintentar</button><br>Mientras tanto puedes usar los alimentos básicos, escanear el código o crear el producto.</div>`;
        const r = $('#pp-retry', body);
        if (r) r.onclick = searchOff;
      }
    };
    q.addEventListener('input', () => { renderLocal(); offOn = false; offResults = []; offButton(); });
    q.addEventListener('keydown', (e) => { if (e.key === 'Enter') { searchOff(); q.blur(); } });
    renderLocal();
    if (initial && withOff) searchOff(); else offButton();
    setTimeout(() => q.focus(), 300);

    // "Volver" desde lo que se abra a continuación: reabre esta búsqueda con el mismo texto.
    const ctx = { back: () => pickProduct(onPick, title, q.value, offOn) };
    const pick = (prod) => onPick(prod, ctx);
    body.addEventListener('click', (e) => {
      if (e.target.closest('#pp-offgo')) { searchOff(); return; }
      const r = e.target.closest('[data-pid]');
      if (r) { close(); pick(state.products.get(r.dataset.pid)); return; }
      const fd = e.target.closest('[data-food]');
      if (fd) {
        const f = foods[Number(fd.dataset.food)];
        const { id, generic, ...rest } = f;
        close();
        pick([...state.products.values()].find((x) => x.genericId === id) || saveProduct({ ...rest, genericId: id, source: 'generic' }));
        return;
      }
      const o = e.target.closest('[data-off]');
      if (o) {
        const p = offResults[Number(o.dataset.off)];
        close();
        const existing = p.barcode && findProductByBarcode(p.barcode);
        if (existing) { pick(existing); return; }
        if (p.complete) { productForm(p, pick, { onBack: ctx.back }); return; }
        // El buscador no trae los datos nutricionales: se piden al abrir el producto.
        toast('Cargando datos del producto…');
        lookupBarcode(p.barcode).then((full) => productForm(full || p, pick, { onBack: ctx.back, ...(full?.complete ? {} : { note: 'Faltan datos nutricionales: complétalos con la etiqueta o léela con la cámara.' }) }))
          .catch(() => productForm(p, pick, { onBack: ctx.back, note: 'Sin conexión: completa los datos con la etiqueta.' }));
      }
    });
    $('#pp-scan', body).onclick = () => { close(); scanProduct(onPick); };
    $('#pp-new', body).onclick = () => { close(); productForm({ name: q.value.trim() }, pick, { onBack: ctx.back }); };
  });
}

// Escanear un código y devolver el producto (propio, de OFF o creado a mano).
export function scanProduct(onPick) {
  let stopScan = () => {};
  sheet('Escanear código', (body, close) => {
    body.innerHTML = `
      <div class="scan-box"><video id="sc-video" playsinline muted></video><div class="scan-frame"></div></div>
      <p class="muted center" id="sc-msg">Apunta al código de barras del producto.</p>
      <div class="search-bar"><input class="input" id="sc-code" inputmode="numeric" placeholder="O escribe el código"><button class="btn" id="sc-go">Buscar</button></div>
      <button class="btn ghost full" id="sc-name">Buscar por nombre</button>`;
    const msg = $('#sc-msg', body);
    const handle = async (code) => {
      stopScan();
      msg.textContent = `Código ${code}: buscando…`;
      const own = findProductByBarcode(code);
      if (own) { close(); onPick(own); return; }
      try {
        const p = await lookupBarcode(code);
        close();
        if (p) productForm(p, onPick, { note: p.complete ? 'Revisa los datos antes de guardar.' : 'Faltan datos nutricionales: complétalos con la etiqueta.' });
        else productForm({ barcode: code }, onPick, { note: 'Este producto no está en Open Food Facts. Copia los datos de la etiqueta (por 100 g).' });
      } catch {
        close();
        productForm({ barcode: code }, onPick, { note: 'Sin conexión: introduce los datos de la etiqueta (por 100 g).' });
      }
    };
    $('#sc-go', body).onclick = () => { const c = $('#sc-code', body).value.trim(); if (c) handle(c); };
    $('#sc-name', body).onclick = () => { stopScan(); close(); pickProduct(onPick, 'Buscar por nombre'); };
    startScanner($('#sc-video', body), handle, (e) => {
      msg.textContent = e && e.name === 'NotAllowedError'
        ? 'Sin permiso para la cámara. Actívalo en Ajustes → Safari → Cámara, o escribe el código.'
        : 'No se pudo abrir la cámara. Escribe el código a mano.';
    }).then((s) => { stopScan = s; });
  }, { onClose: () => stopScan() });
}

// Ficha de producto editable. Al guardar llama onSaved(producto).
export function productForm(p, onSaved, { note = '', onBack } = {}) {
  const v = { name: '', brand: '', per100: { kcal: '', p: '', c: '', f: '' }, servingGrams: '', ...p };
  sheet(p.id ? 'Editar producto' : 'Nuevo producto', (body, close) => {
    body.innerHTML = `
      ${note ? `<p class="note">${esc(note)}</p>` : ''}
      ${v.image ? `<img class="prod-img" src="${esc(v.image)}" alt="">` : ''}
      <label class="field"><span>Nombre</span><input class="input" id="pf-name" value="${esc(v.name)}" required></label>
      <label class="field"><span>Marca</span><input class="input" id="pf-brand" value="${esc(v.brand || '')}"></label>
      <p class="sec">Valores por cada 100 g (o 100 ml si es bebida)</p>
      <label class="btn full label-btn">📷 Leer la etiqueta con la cámara<input type="file" accept="image/*" capture="environment" id="pf-photo" hidden></label>
      <p class="muted small center" id="pf-ai"></p>
      <div class="grid4">
        <label class="field"><span>kcal</span><input class="input" id="pf-kcal" inputmode="decimal" value="${esc(v.per100.kcal)}"></label>
        <label class="field"><span>Proteína</span><input class="input" id="pf-p" inputmode="decimal" value="${esc(v.per100.p)}"></label>
        <label class="field"><span>Carbos</span><input class="input" id="pf-c" inputmode="decimal" value="${esc(v.per100.c)}"></label>
        <label class="field"><span>Grasa</span><input class="input" id="pf-f" inputmode="decimal" value="${esc(v.per100.f)}"></label>
      </div>
      <label class="switch"><input type="checkbox" id="pf-liq" ${v.liquid ? 'checked' : ''}> Es una bebida o líquido (valores por 100 ml)</label>
      <label class="field"><span>Contenido del paquete (g o ml en total, opcional)</span><input class="input" id="pf-pack" inputmode="decimal" value="${esc(v.packageQty || '')}" placeholder="p. ej. 650"></label>
      ${v.packageQty ? `<p class="muted small help">Dato de Open Food Facts${v.packageText ? ` («${esc(v.packageText)}»)` : ''}${v.packageCount ? ` · ${v.packageCount} unidades` : ''}. Compruébalo con tu envase: a veces el mismo código se vende en otros tamaños.</p>` : ''}
      <p class="field-t">Tamaño de 1 unidad o ración (opcional)</p>
      <div class="seg" id="pf-smode"><button class="seg-btn on" data-smode="peso">Por peso</button><button class="seg-btn" data-smode="div">Dividir el paquete</button></div>
      <label class="field" id="pf-serv-w"><span>Peso de 1 unidad o ración</span><input class="input" id="pf-serv" inputmode="decimal" value="${esc(v.servingGrams || '')}" placeholder="p. ej. 125 (1 yogur), 330 (1 lata), 30 (1 loncha)"></label>
      <div id="pf-serv-d" hidden>
        <label class="field"><span>¿En cuántas raciones lo vas a dividir?</span><input class="input" id="pf-ndiv" inputmode="numeric" placeholder="p. ej. 8"></label>
        <p class="muted small help" id="pf-divres">Indica arriba el contenido del paquete y en cuántas raciones lo divides.</p>
      </div>
      <p class="muted small help">No es el paquete entero ni lo que vas a comer ahora: sirve para poder apuntar luego "1 unidad" o "2 raciones" sin pesar. Lo que comes lo indicas en el paso siguiente, y lo que trae el paquete, en Despensa.</p>
      <label class="field"><span>Peso de 1 cucharada en g (opcional, si no se estima)</span><input class="input" id="pf-tbsp" inputmode="decimal" value="${esc(v.tbspGrams || '')}" placeholder="p. ej. 10 para aceite"></label>
      ${v.barcode ? `<p class="muted small">Código: ${esc(v.barcode)}</p>` : ''}
      <button class="btn primary full" id="pf-save">Guardar</button>`;
    const num = (id) => Number(String($(id, body).value).replace(',', '.')) || 0;
    // Ración: por peso, o dividiendo el contenido del paquete entre N (solo fija el peso de la ración).
    let smode = 'peso';
    const divCalc = () => {
      const pack = num('#pf-pack'), n = Math.round(num('#pf-ndiv'));
      const u = $('#pf-liq', body).checked ? 'ml' : 'g';
      const out = $('#pf-divres', body);
      if (pack > 0 && n > 0) { const g = Math.round((pack / n) * 10) / 10; $('#pf-serv', body).value = String(g); out.textContent = `1 ración = ${fmt(g, 1)} ${u} (${fmt(pack)} ${u} ÷ ${n}). Solo sirve para apuntar luego «1 ración»: no cambia lo que tienes en la Despensa.`; }
      else out.textContent = pack > 0 ? 'Indica en cuántas raciones lo divides.' : 'Primero indica arriba el contenido del paquete.';
    };
    $('#pf-smode', body).onclick = (e) => {
      const b = e.target.closest('[data-smode]');
      if (!b) return;
      smode = b.dataset.smode;
      body.querySelectorAll('[data-smode]').forEach((x) => x.classList.toggle('on', x === b));
      $('#pf-serv-w', body).hidden = smode !== 'peso';
      $('#pf-serv-d', body).hidden = smode !== 'div';
      if (smode === 'div') { const pack = num('#pf-pack'), sv = num('#pf-serv'); if (pack && sv && !num('#pf-ndiv')) $('#pf-ndiv', body).value = String(Math.round(pack / sv)); divCalc(); }
    };
    $('#pf-ndiv', body).oninput = divCalc;
    $('#pf-pack', body).addEventListener('input', () => smode === 'div' && divCalc());
    $('#pf-photo', body).onchange = async (e) => {
      const file = e.target.files && e.target.files[0];
      if (!file) return;
      const msg = $('#pf-ai', body);
      msg.textContent = 'Leyendo la etiqueta…';
      try {
        const r = await readLabel(file);
        const set = (id, val) => { if (val != null && val !== '') $(id, body).value = String(Math.round(val * 10) / 10); };
        set('#pf-kcal', r.per100.kcal); set('#pf-p', r.per100.p); set('#pf-c', r.per100.c); set('#pf-f', r.per100.f);
        if (r.servingGrams) set('#pf-serv', r.servingGrams);
        if (r.packageQty) set('#pf-pack', r.packageQty);
        $('#pf-liq', body).checked = !!r.liquid;
        if (r.name && !$('#pf-name', body).value.trim()) $('#pf-name', body).value = r.name;
        msg.textContent = 'Listo. Revisa los números con la etiqueta antes de guardar.';
      } catch (err) {
        console.error(err);
        msg.textContent = err.message === 'NO_TABLE' ? 'No veo una tabla nutricional en la foto. Prueba más cerca y con buena luz.' : aiErrorText(err);
      }
      e.target.value = '';
    };
    $('#pf-save', body).onclick = () => {
      const name = $('#pf-name', body).value.trim();
      if (!name) { toast('Ponle un nombre'); return; }
      const saved = saveProduct({
        ...v,
        name,
        brand: $('#pf-brand', body).value.trim(),
        per100: { kcal: num('#pf-kcal'), p: num('#pf-p'), c: num('#pf-c'), f: num('#pf-f') },
        servingGrams: num('#pf-serv') || null,
        packageQty: num('#pf-pack') || null,
        tbspGrams: num('#pf-tbsp') || null,
        liquid: $('#pf-liq', body).checked,
        complete: true,
      });
      delete saved.complete;
      close();
      onSaved?.(saved);
    };
  }, { onBack });
}

// Pide la cantidad de un producto en g, ml, cucharadas, raciones…
// onDone({ qty, unit, grams, deduct, portions, stash }) — grams = cantidad base (g, o ml en bebidas).
//   deduct: descontar de casa · portions: dividir el paquete en N raciones · stash: {qty, zone} guardar lo que queda
export function askAmount(p, onDone, { confirmLabel = 'Añadir', onEdit, inventory = true, onBack } = {}) {
  p = { ...p };
  const units = unitsFor(p);
  let unit = units.includes(p.lastUnit) ? p.lastUnit : units[0];
  const defQty = (u) => (u === p.lastUnit && p.lastQty ? p.lastQty : u === 'g' || u === 'ml' ? (p.servingGrams || 100) : 1);
  const inv = inventory ? invFor(p.id) : [];
  const have = inv.reduce((a, i) => a + i.qty, 0);
  const first = inv[0];
  const firstUse = first && !first.openedAt && !first.portionSize;
  const base = p.liquid ? 'ml' : 'g';
  const ex = { deduct: true, portions: '', stash: false, stashQty: p.packageQty ? '1' : '', stashUnit: p.packageQty ? 'paq' : base, stashZone: categoryOf(p).zone === 'congelador' ? 'nevera' : categoryOf(p).zone };
  sheet(p.name, (body, close) => {
    const draw = (qty) => {
      const isBase = unit === 'g' || unit === 'ml';
      const quick = isBase ? [50, 100, 150, 200, 250] : [1 / 4, 1 / 3, 1 / 2, 2 / 3, 1, 1.5, 2];
      const uList = unitsFor(p);
      body.innerHTML = `
        <div class="seg units">${uList.map((u) => `<button class="seg-btn ${u === unit ? 'on' : ''}" data-unit="${u}">${u === 'racion' && p.servingGrams ? `raciones (${fmt(p.servingGrams)} ${base})` : UNITS[u].many === 'g' || UNITS[u].many === 'ml' ? UNITS[u].one : UNITS[u].many}</button>`).join('')}</div>
        <div class="amount">
          <input class="input big" id="am-q" inputmode="text" value="${esc(qtyInputText(qty))}" aria-label="Cantidad">
        </div>
        <div class="chips">${quick.map((q) => `<button class="chip" data-q="${q}">${esc(qtyLabel(q, unit))}</button>`).join('')}</div>
        <p class="muted center small" id="am-eq"></p>
        <p class="macro-preview" id="am-prev"></p>
        ${inventory ? (have > 0 ? `
          <div class="inv-box">
            <div class="inv-line">En casa: <b>${fmt(have)} ${base}</b> · ${[...new Set(inv.map((i) => ZONES[i.zone]))].join(', ')}</div>
            <label class="switch"><input type="checkbox" id="am-deduct" ${ex.deduct ? 'checked' : ''}> Descontar de casa</label>
            ${firstUse ? `<label class="field"><span>Primera vez que lo abres: ¿en cuántas raciones lo divides? (opcional)</span>
              <input class="input" id="am-portions" inputmode="numeric" placeholder="p. ej. 4" value="${esc(ex.portions)}"></label>
              ${ex.portions > 0 ? `<p class="muted small">${fmt(first.qty)} ${base} ÷ ${ex.portions} = <b>${fmt(first.qty / ex.portions)} ${base} por ración</b></p>` : ''}` : ''}
          </div>` : `
          <div class="inv-box">
            <label class="switch"><input type="checkbox" id="am-stash" ${ex.stash ? 'checked' : ''}> Es de una compra nueva: guardar el resto en casa</label>
            ${ex.stash ? `<div class="grid3 stash">
              <label class="field"><span>Has comprado</span><input class="input" id="am-sq" inputmode="text" value="${esc(ex.stashQty)}" placeholder="0"></label>
              <label class="field"><span>Unidad</span><select class="input" id="am-su">
                ${p.packageQty ? `<option value="paq" ${ex.stashUnit === 'paq' ? 'selected' : ''}>paquetes (${fmt(p.packageQty)} ${base})</option>` : ''}
                <option value="${base}" ${ex.stashUnit === base ? 'selected' : ''}>${base}</option>
                ${p.servingGrams ? `<option value="uds" ${ex.stashUnit === 'uds' ? 'selected' : ''}>unidades (${fmt(p.servingGrams)} ${base})</option>` : ''}
              </select></label>
              <label class="field"><span>Dónde</span><select class="input" id="am-sz">${Object.entries(ZONES).map(([k, v]) => `<option value="${k}" ${k === ex.stashZone ? 'selected' : ''}>${v}</option>`).join('')}</select></label>
              <p class="muted small help span3" id="am-left"></p>
            </div>` : ''}
          </div>`) : ''}
        <div class="row-actions">
          <button class="btn ghost" id="am-fav">${p.fav ? '★ Favorito' : '☆ Favorito'}</button>
          ${onEdit ? '<button class="btn ghost" id="am-edit">Editar producto</button>' : ''}
        </div>
        <button class="btn primary full" id="am-ok">${esc(confirmLabel)}</button>`;
      const inp = $('#am-q', body);
      const read = () => parseQty(inp.value);
      const boughtBase = () => {
        const sq = $('#am-sq', body) ? parseQty($('#am-sq', body).value) : parseQty(ex.stashQty);
        const su = $('#am-su', body) ? $('#am-su', body).value : ex.stashUnit;
        return su === 'paq' ? sq * (p.packageQty || 0) : su === 'uds' ? sq * (p.servingGrams || 0) : sq;
      };
      const prev = () => {
        const g = toBase(p, read(), unit);
        const isB = unit === 'g' || unit === 'ml';
        $('#am-eq', body).textContent = isB ? '' : `≈ ${fmt(g)} ${base}${!p.liquid && !p.tbspGrams && unit !== 'racion' ? ' (estimado)' : ''}`;
        $('#am-prev', body).textContent = macroLine(macrosFor(p.per100, g));
        const left = $('#am-left', body);
        if (left) {
          const b = boughtBase();
          left.innerHTML = b > 0
            ? `Compra: ${fmt(b)} ${base} − lo que comes ahora (${fmt(g)} ${base}) = <b>quedan ${fmt(Math.max(0, b - g))} ${base} en casa</b>`
            : 'Indica cuánto has comprado.';
        }
      };
      const sync = () => {
        if ($('#am-deduct', body)) ex.deduct = $('#am-deduct', body).checked;
        if ($('#am-portions', body)) ex.portions = Math.max(0, parseInt($('#am-portions', body).value, 10) || 0) || '';
        if ($('#am-stash', body)) ex.stash = $('#am-stash', body).checked;
        if ($('#am-sq', body)) ex.stashQty = $('#am-sq', body).value;
        if ($('#am-su', body)) ex.stashUnit = $('#am-su', body).value;
        if ($('#am-sz', body)) ex.stashZone = $('#am-sz', body).value;
      };
      inp.addEventListener('input', prev);
      prev();
      $$('[data-q]', body).forEach((b) => (b.onclick = () => { inp.value = qtyInputText(Number(b.dataset.q)); prev(); }));
      $$('[data-unit]', body).forEach((b) => (b.onclick = () => { sync(); unit = b.dataset.unit; draw(defQty(unit)); }));
      const pi = $('#am-portions', body);
      if (pi) pi.addEventListener('change', () => {
        sync();
        if (ex.portions > 0) { p.servingGrams = Math.round((first.qty / ex.portions) * 10) / 10; unit = 'racion'; draw(1); }
        else draw(read());
      });
      const st = $('#am-stash', body);
      if (st) st.addEventListener('change', () => { sync(); draw(read()); });
      ['#am-sq', '#am-su'].forEach((id) => { const el = $(id, body); if (el) el.addEventListener(id === '#am-sq' ? 'input' : 'change', prev); });
      prev();
      $('#am-fav', body).onclick = (e) => { toggleFav('product', p.id); p.fav = !p.fav; e.target.textContent = p.fav ? '★ Favorito' : '☆ Favorito'; };
      if (onEdit) $('#am-edit', body).onclick = () => { close(); onEdit(); };
      $('#am-ok', body).onclick = () => {
        sync();
        const q = read();
        if (!(q > 0)) { toast('Indica la cantidad'); return; }
        const left = Math.round((boughtBase() - toBase(p, q, unit)) * 10) / 10;
        if (!have && ex.stash && !(boughtBase() > 0)) { toast('Indica cuánto has comprado'); return; }
        close();
        saveProduct({ ...p, lastUnit: unit, lastQty: q });
        onDone({
          qty: q, unit, grams: Math.round(toBase(p, q, unit) * 10) / 10,
          deduct: have > 0 && ex.deduct,
          portions: firstUse && ex.portions > 0 ? { count: ex.portions, size: p.servingGrams } : null,
          stash: !have && ex.stash && left > 0 ? { qty: left, zone: ex.stashZone, bought: boughtBase() } : null,
        });
      };
      setTimeout(() => { inp.focus(); inp.select(); }, 300);
    };
    draw(defQty(unit));
  }, { onBack });
}
