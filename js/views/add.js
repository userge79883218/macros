// Añadir comida al diario: productos, mains, sides, recetas y platos combinados.
import { state, addEntry, uuid, deductInv, invFor, saveInv, saveProduct } from '../store.js';
import { expiryFor } from '../rules.js';
import { parseQty, qtyInputText, qtyLabel } from '../units.js';
import { todayStr, addDays } from '../calc.js';
import { macrosFor, mealMacros, scaleMacros } from '../calc.js';
import { esc, $, $$, sheet, toast, fmt, macroLine } from '../ui.js';
import { pickProduct, scanProduct, askAmount, productForm } from './pickers.js';
import { FOODS } from '../foods.js';

export const SLOTS = { desayuno: 'Desayuno', comida: 'Comida', cena: 'Cena', snacks: 'Snacks' };
export const TYPE_LABEL = { main: 'Main', side: 'Side', receta: 'Receta' };
// Momento del día de una receta (solo para clasificar: se puede añadir a cualquier comida).
export const WHEN = { desayuno: 'Desayuno', comida: 'Comida', cena: 'Cena', snacks: 'Snack' };
export const whenText = (m) => (m.when || []).filter((k) => WHEN[k]).map((k) => WHEN[k]).join(' · ');
const BREAKFASTY = /avena|porridge|yogur|skyr|tostada|tortitas|crepe|batido|smoothie|granola|muesli|cereales|bizcocho|magdalena|desayuno|reques|galleta|pancake|overnight/i;
// Para recetas que llegan sin clasificar (recetario, ejemplos): una primera estimación que puedes cambiar.
export const guessWhen = (name) => (BREAKFASTY.test(name) ? ['desayuno', 'snacks'] : ['comida', 'cena']);

export function defaultSlot() {
  const h = new Date().getHours();
  if (h < 11) return 'desayuno';
  if (h < 16) return 'comida';
  if (h < 19) return 'snacks';
  return 'cena';
}

// Al abrir un paquete, la caducidad pasa a la de "abierto" si es más corta.
const onOpen = (product) => (it) => {
  const opened = expiryFor(product, { zone: it.zone, opened: true });
  return { openedAt: Date.now(), expiresAt: Math.min(it.expiresAt || Infinity, opened) };
};

// Descuenta de casa los ingredientes (lista de {productId, grams}).
export function deductItems(items) {
  const taken = [];
  for (const it of items) {
    const prod = state.products.get(it.productId) || { name: '' };
    taken.push(...deductInv(it.productId, it.grams, { onOpen: onOpen(prod) }));
  }
  return taken;
}

export const hasInventory = (items) => items.some((it) => invFor(it.productId).length);

// Día al que se añaden las comidas desde la hoja Añadir (hoy o mañana para meal prep).
let targetDate = null;
const entryDate = () => targetDate || state.date;
export const resetTargetDate = () => { targetDate = null; };

// amt = { qty, unit, grams, deduct?, portions?, stash? } (grams = g, o ml en bebidas)
export function logProduct(p, slot, amt, extra = {}) {
  if (amt.portions) {
    const first = invFor(p.id)[0];
    if (first) saveInv({ ...first, portionSize: amt.portions.size, portionCount: amt.portions.count });
    saveProduct({ ...state.products.get(p.id), servingGrams: amt.portions.size });
  }
  const items = [{ productId: p.id, grams: amt.grams }];
  const deducted = amt.deduct ? deductItems(items) : [];
  if (amt.stash) {
    const now = Date.now();
    saveInv({
      productId: p.id, name: p.name, zone: amt.stash.zone, qty: amt.stash.qty, initialQty: amt.stash.bought || amt.stash.qty + amt.grams,
      purchasedAt: now, openedAt: now, expiresAt: expiryFor(p, { zone: amt.stash.zone, opened: true }),
    });
  }
  addEntry({
    date: entryDate(), slot, kind: 'product', refId: p.id, name: p.name, liquid: !!p.liquid,
    amount: amt.qty, unit: amt.unit, macros: macrosFor(p.per100, amt.grams),
    items, deducted, ...extra,
  });
}

// factor: raciones (receta) o multiplicador de la porción guardada (main/side)
export function mealItems(meal, factor) {
  const perUnit = meal.type === 'receta' ? 1 / Math.max(1, meal.servings || 1) : 1;
  return (meal.items || []).map((it) => ({ productId: it.productId, grams: Math.round(it.grams * perUnit * factor) }));
}

export function logMeal(meal, slot, factor, extra = {}, { deduct = true } = {}) {
  const mm = mealMacros(meal, state.products);
  const base = meal.type === 'receta' ? mm.perServing : mm.total;
  const items = mealItems(meal, factor);
  const deducted = deduct ? deductItems(items) : [];
  addEntry({
    date: entryDate(), slot, kind: 'meal', refId: meal.id, name: meal.name, mealType: meal.type,
    amount: factor, unit: meal.type === 'receta' ? 'ración' : '×',
    macros: scaleMacros(base, factor), items, deducted,
    ...extra,
  });
}

function addProductFlow(p, slot, after, ctx) {
  askAmount(p, (amt) => { logProduct(p, slot, amt); toast(`${p.name} añadido`); after?.(); }, {
    onEdit: () => productForm(p, (np) => addProductFlow(np, slot, after, ctx)),
    onBack: ctx?.back,
  });
}

function askFactor(meal, onDone) {
  const isRec = meal.type === 'receta';
  const mm = mealMacros(meal, state.products);
  const base = isRec ? mm.perServing : mm.total;
  sheet(meal.name, (body, close) => {
    const opts = isRec ? [1 / 3, 1 / 2, 2 / 3, 1, 1.5, 2] : [1 / 3, 1 / 2, 2 / 3, 0.75, 1, 1.25, 1.5, 2];
    body.innerHTML = `
      <p class="muted">${isRec ? `Receta de ${(meal.servings || 1) === 1 ? "1 ración" : `${meal.servings} raciones`}. ¿Cuántas comes?` : `Porción guardada: ${fmt(mm.grams)} g. Ajusta si comes más o menos.`}</p>
      <div class="amount"><input class="input big" id="mf-x" inputmode="text" value="1"><span class="unit">${isRec ? 'raciones' : '×'}</span></div>
      <div class="chips">${opts.map((o) => `<button class="chip" data-x="${o}">${esc(qtyLabel(o, 'racion').replace(/ raci(ón|ones)$/, ''))}</button>`).join('')}</div>
      <p class="macro-preview" id="mf-prev"></p>
      ${hasInventory(meal.items || []) ? '<label class="switch inv-box"><input type="checkbox" id="mf-deduct" checked> Descontar ingredientes de casa</label>' : ''}
      <button class="btn primary full" id="mf-ok">Añadir</button>
      <button class="btn full" id="mf-adj">Ajustar cantidades a mis macros</button>`;
    const inp = $('#mf-x', body);
    const prev = () => { $('#mf-prev', body).textContent = macroLine(scaleMacros(base, parseQty(inp.value))); };
    inp.addEventListener('input', prev);
    prev();
    $$('[data-x]', body).forEach((b) => (b.onclick = () => { inp.value = qtyInputText(Number(b.dataset.x)); prev(); }));
    $('#mf-ok', body).onclick = () => {
      const x = parseQty(inp.value);
      if (!(x > 0)) { toast('Indica la cantidad'); return; }
      const d = $('#mf-deduct', body);
      close();
      onDone(x, { deduct: d ? d.checked : false });
    };
    $('#mf-adj', body).onclick = () => {
      const x = parseQty(inp.value) || 1;
      const d = $('#mf-deduct', body);
      close();
      onDone(x, { deduct: d ? d.checked : false, adjust: true });
    };
  });
}

// Objetivo para una comida: lo que falta del día, o una parte si aún quedan más comidas.
export function mealTarget(slot, rem, dayT) {
  const lastMeal = slot === 'cena' || new Date().getHours() >= 19;
  const share = { desayuno: 0.25, comida: 0.35, snacks: 0.12, cena: 0.3 }[slot] || 0.3;
  if (lastMeal) return rem;
  const k = (key) => Math.max(0, Math.min(rem[key], dayT[key] * share * 1.15));
  return { kcal: k('kcal'), p: k('p'), c: k('c'), f: k('f') };
}

async function adjustSheet(meal, slot, x, deduct) {
  const { targetsFor, consumedFor } = await import('./day.js');
  const { optimize } = await import('../optimize.js');
  const date = entryDate();
  const dayT = targetsFor(date);
  const done = consumedFor(date);
  const rem = { kcal: Math.max(0, dayT.kcal - done.kcal), p: Math.max(0, dayT.p - done.p), c: Math.max(0, dayT.c - done.c), f: Math.max(0, dayT.f - done.f) };
  const target = mealTarget(slot, rem, dayT);
  const items = mealItems(meal, x).map((it) => {
    const p = state.products.get(it.productId);
    const avail = invFor(it.productId).reduce((a, i) => a + i.qty, 0);
    return p ? { ...it, per100: p.per100, name: p.name, available: avail > 0 ? avail : undefined } : null;
  }).filter(Boolean);
  const r = optimize(items, target);
  const orig = optimize(items, target, { rounds: 0 }).macros;
  sheet(`Ajustar: ${meal.name}`, (body, close) => {
    body.innerHTML = `
      <p class="muted small">Objetivo para esta comida: ${macroLine(target)}</p>
      <div class="list">${r.items.map((it) => `<div class="row static"><div class="row-main"><div class="row-title">${esc(it.name)}</div>
        <div class="row-sub">${it.newGrams === Math.round(it.grams) ? `${fmt(it.grams)} g (igual)` : `${fmt(it.grams)} → <b>${fmt(it.newGrams)} g</b>`}${it.available != null && it.newGrams >= it.available ? ' · todo lo que tienes' : ''}</div></div></div>`).join('')}</div>
      <p class="small">Original: ${macroLine(orig)}</p>
      <p class="macro-preview">Ajustada: ${macroLine(r.macros)}</p>
      <p class="muted small">La proteína principal nunca baja, la base (arroz, pasta…) se mueve hasta ±35 % y aceites y salsas casi no cambian.</p>
      <button class="btn primary full" id="aj-ok">Añadir la versión ajustada</button>
      <button class="btn full" id="aj-orig">Añadir la original</button>`;
    $('#aj-ok', body).onclick = () => {
      const newItems = r.items.map((it) => ({ productId: it.productId, grams: it.newGrams }));
      const deducted = deduct ? deductItems(newItems) : [];
      addEntry({
        date: entryDate(), slot, kind: 'meal', refId: meal.id, name: `${meal.name} (ajustada)`, mealType: meal.type,
        amount: x, unit: meal.type === 'receta' ? 'ración' : '×', macros: r.macros, items: newItems, deducted, modified: true,
      });
      close();
      toast('Añadida la versión ajustada');
    };
    $('#aj-orig', body).onclick = () => { logMeal(meal, slot, x, {}, { deduct }); close(); toast(`${meal.name} añadido`); };
  });
}

function mealRow(m) {
  const mm = mealMacros(m, state.products);
  const mac = m.type === 'receta' ? mm.perServing : mm.total;
  return `<button class="row" data-mid="${esc(m.id)}">
    <div class="row-main"><div class="row-title">${esc(m.name)}${m.fav ? ' <span class="star">★</span>' : ''}</div>
    <div class="row-sub">${m.type === 'receta' ? 'por ración · ' : ''}${macroLine(mac)}</div>
    ${whenText(m) ? `<div class="row-sub when">${esc(whenText(m))}</div>` : ''}</div>
    <span class="badge t-${m.type}">${TYPE_LABEL[m.type]}</span></button>`;
}

export function openAdd(slot = defaultSlot()) {
  targetDate = state.date;
  const d0 = state.date, d1 = addDays(state.date, 1);
  const dayName = (d) => (d === todayStr() ? 'Hoy' : d === addDays(todayStr(), 1) ? 'Mañana' : d.slice(8) + '/' + d.slice(5, 7));
  sheet('Añadir', (body, close) => {
    let tab = 'recientes';
    const draw = () => {
      body.innerHTML = `
        <div class="seg day">${[d0, d1].map((d) => `<button class="seg-btn ${d === targetDate ? 'on' : ''}" data-day="${d}">Para ${dayName(d).toLowerCase()}</button>`).join('')}</div>
        <div class="seg">${Object.entries(SLOTS).map(([k, v]) => `<button class="seg-btn ${k === slot ? 'on' : ''}" data-slot="${k}">${v}</button>`).join('')}</div>
        <div class="search-bar">
          <button class="input fake-search" id="ad-search">🔍 Buscar por nombre…</button>
          <button class="btn" id="ad-scan">Escanear</button>
        </div>
        <div class="tabs four">
          ${[['recientes', 'Recientes'], ['comidas', 'Mis recetas'], ['plato', 'Main + sides'], ['productos', 'Productos']].map(([k, v]) => `<button class="tab ${tab === k ? 'on' : ''}" data-tab="${k}">${v}</button>`).join('')}
        </div>
        <div id="ad-content"></div>`;
      const c = $('#ad-content', body);
      if (tab === 'recientes') c.innerHTML = recents();
      if (tab === 'comidas') c.innerHTML = mealsList();
      if (tab === 'plato') plate(c, slot, close);
      if (tab === 'productos') baseFoods(c);
    };
    const recents = () => {
      const items = [
        ...[...state.products.values()].map((p) => ({ k: 'p', x: p })),
        ...[...state.meals.values()].map((m) => ({ k: 'm', x: m })),
      ].filter((i) => i.x.lastUsed || i.x.fav)
        .sort((a, b) => (b.x.fav ? 1 : 0) - (a.x.fav ? 1 : 0) || (b.x.lastUsed || 0) - (a.x.lastUsed || 0))
        .slice(0, 30);
      if (!items.length) return `<p class="muted pad">Aquí aparecerán tus favoritos y lo que comes a menudo.</p>`;
      return `<div class="list">${items.map((i) => (i.k === 'm' ? mealRow(i.x) : productRowSimple(i.x))).join('')}</div>`;
    };
    const mealsList = () => {
      const ms = [...state.meals.values()].sort((a, b) => a.name.localeCompare(b.name, 'es'));
      if (!ms.length) return `<p class="muted pad">Aún no tienes mains, sides ni recetas. Créalos en la pestaña Comidas.</p>`;
      // Primero las pensadas para esta comida; el resto debajo (se pueden añadir igual).
      const fit = ms.filter((m) => (m.when || []).includes(slot));
      const rest = ms.filter((m) => !(m.when || []).includes(slot));
      return (fit.length ? `<h3 class="sec">Para ${SLOTS[slot].toLowerCase()}</h3><div class="list">${fit.map(mealRow).join('')}</div>` : '')
        + ['receta', 'main', 'side'].map((t) => {
          const l = rest.filter((m) => m.type === t);
          const plural = { receta: ['Recetas', 'Otras recetas'], main: ['Mains', 'Otros mains'], side: ['Sides', 'Otros sides'] }[t][fit.length ? 1 : 0];
          return l.length ? `<h3 class="sec">${plural}</h3><div class="list">${l.map(mealRow).join('')}</div>` : '';
        }).join('');
    };
    body.addEventListener('click', (e) => {
      const dd = e.target.closest('[data-day]');
      if (dd) { targetDate = dd.dataset.day; draw(); return; }
      const s = e.target.closest('[data-slot]');
      if (s) { slot = s.dataset.slot; draw(); return; }
      const t = e.target.closest('[data-tab]');
      if (t) { tab = t.dataset.tab; draw(); return; }
      if (e.target.closest('#ad-scan')) { close(); scanProduct((p) => addProductFlow(p, slot)); return; }
      if (e.target.closest('#ad-search')) { close(); pickProduct((p, ctx) => addProductFlow(p, slot, undefined, ctx), 'Buscar por nombre'); return; }
      const bf = e.target.closest('[data-bfood]');
      if (bf) {
        const f = FOODS[Number(bf.dataset.bfood)];
        const { id, generic, ...rest } = f;
        const own = [...state.products.values()].find((p) => p.genericId === id);
        close();
        addProductFlow(own || saveProduct({ ...rest, genericId: id, source: 'generic' }), slot);
        return;
      }
      const pr = e.target.closest('[data-pid]');
      if (pr) { close(); addProductFlow(state.products.get(pr.dataset.pid), slot); return; }
      const mr = e.target.closest('[data-mid]');
      if (mr && tab !== 'plato') {
        const meal = state.meals.get(mr.dataset.mid);
        close();
        askFactor(meal, (x, opt) => { if (opt.adjust) adjustSheet(meal, slot, x, opt.deduct); else { logMeal(meal, slot, x, {}, opt); toast(`${meal.name} añadido`); } });
      }
    });
    draw();
  });
}

// Solo los alimentos básicos (sin marcas), con un filtro.
let baseQ = '';
function baseFoods(c) {
  const norm = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  c.innerHTML = `<input type="search" class="input" id="ad-bq" placeholder="Filtrar alimentos básicos…" value="${esc(baseQ)}"><div class="list" id="ad-bl"></div>`;
  const list = $('#ad-bl', c);
  const fill = () => {
    const words = norm(baseQ).split(/\s+/).filter(Boolean);
    const shown = FOODS.map((f, i) => ({ f, i })).filter(({ f }) => words.every((w) => norm(f.name).includes(w)))
      .sort((a, b) => a.f.name.localeCompare(b.f.name, 'es'));
    list.innerHTML = shown.length ? shown.map(({ f, i }) => `<button class="row" data-bfood="${i}"><div class="row-main"><div class="row-title">${esc(f.name)}</div>
      <div class="row-sub">${fmt(f.per100.kcal)} kcal · P ${fmt(f.per100.p, 1)} · C ${fmt(f.per100.c, 1)} · G ${fmt(f.per100.f, 1)} / 100 ${f.liquid ? 'ml' : 'g'}</div></div></button>`).join('')
      : '<p class="muted pad">No hay ningún alimento básico con ese nombre. Prueba con «Buscar por nombre».</p>';
  };
  const q = $('#ad-bq', c);
  q.oninput = () => { baseQ = q.value; fill(); };
  fill();
}

function productRowSimple(p) {
  return `<button class="row" data-pid="${esc(p.id)}"><div class="row-main"><div class="row-title">${esc(p.name)}${p.fav ? ' <span class="star">★</span>' : ''}</div>
    <div class="row-sub">${fmt(p.per100.kcal)} kcal · P ${fmt(p.per100.p, 1)} / 100 g</div></div><span class="badge">Producto</span></button>`;
}

// Constructor de plato: un main y varios sides, cada uno con su porción.
function plate(c, slot, close) {
  const mains = [...state.meals.values()].filter((m) => m.type === 'main');
  const sides = [...state.meals.values()].filter((m) => m.type === 'side');
  if (!mains.length && !sides.length) {
    c.innerHTML = `<p class="muted pad">Crea primero algún main (pollo, salmón…) y algún side (arroz, ensalada…) en la pestaña Comidas.</p>`;
    return;
  }
  const sel = new Map(); // id -> factor
  const draw = () => {
    const chosen = [...sel.entries()].map(([id, x]) => ({ m: state.meals.get(id), x }));
    const tot = chosen.reduce((a, { m, x }) => {
      const t = scaleMacros(mealMacros(m, state.products).total, x);
      return { kcal: a.kcal + t.kcal, p: a.p + t.p, c: a.c + t.c, f: a.f + t.f };
    }, { kcal: 0, p: 0, c: 0, f: 0 });
    const item = (m) => {
      const on = sel.has(m.id);
      return `<div class="pick ${on ? 'on' : ''}">
        <button class="pick-name" data-toggle="${esc(m.id)}">${on ? '✓ ' : ''}${esc(m.name)}</button>
        ${on ? `<div class="stepper"><button data-dec="${esc(m.id)}">−</button><span>×${fmt(sel.get(m.id), 2)}</span><button data-inc="${esc(m.id)}">+</button></div>` : ''}
      </div>`;
    };
    c.innerHTML = `
      ${mains.length ? `<h3 class="sec">Main</h3>${mains.map(item).join('')}` : ''}
      ${sides.length ? `<h3 class="sec">Sides</h3>${sides.map(item).join('')}` : ''}
      <p class="macro-preview">${chosen.length ? macroLine(tot) : 'Elige un main y sus sides'}</p>
      <button class="btn primary full" id="pl-ok" ${chosen.length ? '' : 'disabled'}>Añadir plato</button>`;
  };
  c.onclick = (e) => {
    const t = e.target.closest('[data-toggle]');
    if (t) {
      const id = t.dataset.toggle;
      const m = state.meals.get(id);
      if (sel.has(id)) sel.delete(id);
      else {
        if (m.type === 'main') for (const k of [...sel.keys()]) if (state.meals.get(k).type === 'main') sel.delete(k);
        sel.set(id, 1);
      }
      draw();
      return;
    }
    const inc = e.target.closest('[data-inc]');
    if (inc) { sel.set(inc.dataset.inc, Math.min(3, sel.get(inc.dataset.inc) + 0.25)); draw(); return; }
    const dec = e.target.closest('[data-dec]');
    if (dec) { sel.set(dec.dataset.dec, Math.max(0.25, sel.get(dec.dataset.dec) - 0.25)); draw(); return; }
    if (e.target.closest('#pl-ok')) {
      const groupId = uuid();
      const names = [...sel.keys()].map((id) => state.meals.get(id).name);
      for (const [id, x] of sel) logMeal(state.meals.get(id), slot, x, { groupId, groupName: names.join(' + ') });
      close();
      toast(targetDate !== todayStr() && targetDate > todayStr() ? 'Plato planificado' : 'Plato añadido');
    }
  };
  draw();
}
