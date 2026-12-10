// Pantalla Casa: nevera, congelador y despensa.
import { state, saveInv, deleteInv, saveProduct } from '../store.js';
import { ZONES, categoryOf, canFreeze, expiryFor, daysLeft, daysFromNow } from '../rules.js';
import { esc, $, sheet, toast, fmt } from '../ui.js';
import { pickProduct, scanProduct } from './pickers.js';
import { receiptSheet } from './receipt.js';
import { forecastCard, shopSettingsSheet, basketHtml, bindBasket, syncAutoBasket, daysLeftMap } from './shopping.js';

let zone = 'nevera';

const productOf = (it) => state.products.get(it.productId) || { name: it.name };
const baseOf = (it) => (productOf(it).liquid ? 'ml' : 'g');

function expiryText(it) {
  const d = daysLeft(it.expiresAt);
  if (d == null) return '';
  if (it.zone === 'congelador') return `congelado · hasta ${new Date(it.expiresAt).toLocaleDateString('es-ES', { day: 'numeric', month: 'short' })}`;
  if (d < 0) return `caducó hace ${-d} día${d === -1 ? '' : 's'}`;
  if (d === 0) return 'caduca hoy';
  if (d === 1) return 'caduca mañana';
  if (d > 60) return '';
  return `caduca en ${d} días`;
}

function amountText(it) {
  const base = baseOf(it);
  const p = productOf(it);
  const per = it.portionSize || p.servingGrams;
  const units = per ? ` · ≈ ${fmt(it.qty / per, 1)} ${it.portionSize ? 'raciones' : 'uds'}` : '';
  return `${fmt(it.qty)} ${base}${units}`;
}

export function invLabel(it) {
  const parts = [amountText(it), ZONES[it.zone]];
  const e = expiryText(it);
  if (e) parts.push(e);
  if (it.openedAt && it.zone !== 'congelador') parts.push('abierto');
  return esc(parts.join(' · '));
}

// Artículos (no congelados) que caducan en `days` días o menos.
export function expiringSoon(days = 1) {
  return [...state.inventory.values()]
    .filter((it) => it.zone !== 'congelador' && it.qty > 0 && it.expiresAt && daysLeft(it.expiresAt) <= days)
    .sort((a, b) => a.expiresAt - b.expiresAt);
}

const urgency = (it) => {
  if (it.zone === 'congelador') return '';
  const d = daysLeft(it.expiresAt);
  return d == null ? '' : d <= 0 ? 'bad' : d <= 2 ? 'warn' : '';
};

export function renderHome(root) {
  const items = [...state.inventory.values()].filter((i) => i.qty > 0);
  const counts = Object.fromEntries(Object.keys(ZONES).map((z) => [z, items.filter((i) => i.zone === z).length]));
  const pending = [...state.basket.values()].filter((b) => !b.done).length;
  const segs = [...Object.entries(ZONES), ['cesta', 'Cesta']];
  syncAutoBasket();
  if (zone === 'cesta') {
    root.innerHTML = `
      <header class="topbar"><h1>Despensa</h1></header>
      <div class="seg">${segs.map(([k, v]) => `<button class="seg-btn ${k === zone ? 'on' : ''}" data-zone="${k}">${v}${k === 'cesta' ? (pending ? ` (${pending})` : '') : counts[k] ? ` (${counts[k]})` : ''}</button>`).join('')}</div>
      ${basketHtml()}
      <div class="spacer"></div>`;
  } else {
    const dl = daysLeftMap();
    const list = items.filter((i) => i.zone === zone).sort((a, b) => (a.expiresAt || Infinity) - (b.expiresAt || Infinity));
    const soon = expiringSoon(2);
    root.innerHTML = `
      <header class="topbar"><h1>Despensa</h1></header>
      <div class="seg">${segs.map(([k, v]) => `<button class="seg-btn ${k === zone ? 'on' : ''}" data-zone="${k}">${v}${k === 'cesta' ? (pending ? ` (${pending})` : '') : counts[k] ? ` (${counts[k]})` : ''}</button>`).join('')}</div>
      <div class="quick">
        <button class="btn primary" id="hm-add">+ Añadir producto</button>
        <button class="btn" id="hm-scan">Escanear compra</button>
      </div>
      <button class="btn full" id="hm-receipt">Ticket o pedido online</button>
      ${forecastCard()}
      ${soon.length && zone !== 'congelador' ? `<p class="note">${soon.length === 1 ? '1 producto caduca' : `${soon.length} productos caducan`} en 2 días o menos. Tócalo para gastarlo o congelarlo.</p>` : ''}
      <section class="card">
        ${list.length ? `<div class="list">${list.map((it) => `<button class="row" data-inv="${esc(it.id)}">
            <div class="row-main"><div class="row-title">${esc(it.name)}</div><div class="row-sub">${invLabel(it)}${dl.has(it.productId) && it.zone !== 'congelador' ? ` · te dura ≈ ${dl.get(it.productId)} día${dl.get(it.productId) === 1 ? '' : 's'}` : ''}</div></div>
            ${urgency(it) ? `<span class="dot ${urgency(it)}"></span>` : ''}</button>`).join('')}</div>`
          : `<p class="muted pad">${zone === 'congelador' ? 'Nada en el congelador.' : `La ${ZONES[zone].toLowerCase()} está vacía.`} Añade la compra con los botones de arriba.</p>`}
      </section>
      <div class="spacer"></div>`;
  }
  if (!root.dataset.basketBound) {
    root.dataset.basketBound = '1';
    bindBasket(root, { onBought: (p) => addToHome(p) });
  }
  root.onclick = (e) => {
    const z = e.target.closest('[data-zone]');
    if (z) { zone = z.dataset.zone; renderHome(root); return; }
    const r = e.target.closest('[data-inv]');
    if (r) { invItemSheet(state.inventory.get(r.dataset.inv)); return; }
    if (e.target.closest('#fc-setup')) { shopSettingsSheet(); return; }
    if (e.target.closest('#hm-scan')) { scanLoop(); return; }
    if (e.target.closest('#hm-receipt')) { receiptSheet(); return; }
    if (e.target.closest('#hm-add')) pickProduct((p, ctx) => addToHome(p, { onBack: ctx?.back }), 'Añadir a casa');
  };
}

// Escanear la compra: tras guardar cada producto, ofrece escanear el siguiente.
function scanLoop() {
  scanProduct((p) => addToHome(p, { next: scanLoop }));
}

// Formulario para meter un producto en casa.
export function addToHome(p, { next, onBack } = {}) {
  const cat = categoryOf(p);
  const base = p.liquid ? 'ml' : 'g';
  let z = cat.zone;
  sheet(`Añadir a casa: ${p.name}`, (body, close) => {
    const draw = () => {
      const exp = expiryFor(p, { zone: z, opened: false });
      body.innerHTML = `
        <div class="seg">${Object.entries(ZONES).map(([k, v]) => `<button class="seg-btn ${k === z ? 'on' : ''}" data-z="${k}">${v}</button>`).join('')}</div>
        <div class="grid2">
          <label class="field"><span>Cantidad comprada</span><input class="input" id="ah-q" inputmode="decimal" value="${esc($('#ah-q', body)?.value ?? (p.packageQty ? 1 : ''))}" placeholder="${p.servingGrams ? '6' : '650'}"></label>
          <label class="field"><span>Unidad</span><select class="input" id="ah-u">
            ${p.packageQty ? `<option value="paq" selected>paquetes (${fmt(p.packageQty)} ${base})</option>` : ''}
            <option value="base">${base}</option>
            <option value="uds" ${p.servingGrams && !p.packageQty ? 'selected' : ''}>unidades${p.servingGrams ? ` (${fmt(p.servingGrams)} ${base})` : ''}</option>
          </select></label>
        </div>
        <p class="muted small center" id="ah-total"></p>
        ${p.packageQty ? `<p class="muted small help">Según el producto, el paquete trae <b>${fmt(p.packageQty)} ${base}</b>${p.packageCount && p.servingGrams ? ` (${p.packageCount} × ${fmt(p.servingGrams)} ${base})` : ''}. Comprueba que coincide con tu envase; si has comprado varios, pon cuántos paquetes.</p>` : ''}
        <label class="field" id="ah-per-f" ${p.servingGrams ? 'hidden' : ''}><span>Peso de cada unidad (${base})</span><input class="input" id="ah-per" inputmode="decimal"></label>
        <label class="field"><span>Caduca (${esc(cat.label.toLowerCase())}: fecha estimada, cámbiala si quieres)</span>
          <input class="input" type="date" id="ah-exp" value="${new Date(exp).toISOString().slice(0, 10)}"></label>
        <label class="field"><span>Dividir en raciones (opcional)</span><input class="input" id="ah-por" inputmode="numeric" placeholder="p. ej. 4"></label>
        ${z === 'congelador' && !canFreeze(p) ? '<p class="note">Este tipo de alimento no se suele congelar bien.</p>' : ''}
        <button class="btn primary full" id="ah-ok">Guardar</button>
        ${next ? '<button class="btn full" id="ah-next">Guardar y escanear otro</button>' : ''}`;
      const syncUnit = () => {
        $('#ah-per-f', body).hidden = !($('#ah-u', body).value === 'uds' && !p.servingGrams);
        const q = Number($('#ah-q', body).value.replace(',', '.')) || 0;
        const u = $('#ah-u', body).value;
        const tot = u === 'paq' ? q * p.packageQty : u === 'uds' ? q * (p.servingGrams || Number($('#ah-per', body).value.replace(',', '.')) || 0) : q;
        $('#ah-total', body).textContent = u !== 'base' && tot > 0 ? `= ${fmt(tot)} ${base} en total` : '';
      };
      $('#ah-u', body).onchange = syncUnit;
      $('#ah-q', body).oninput = syncUnit;
      $('#ah-per', body).oninput = syncUnit;
      syncUnit();
    };
    const save = () => {
      const q = Number($('#ah-q', body).value.replace(',', '.')) || 0;
      if (!(q > 0)) { toast('Indica la cantidad'); return false; }
      const unitSel = $('#ah-u', body).value;
      const byUnits = unitSel === 'uds';
      let per = p.servingGrams;
      if (byUnits && !per) {
        per = Number($('#ah-per', body).value.replace(',', '.')) || 0;
        if (!(per > 0)) { toast('Indica el peso de cada unidad'); return false; }
        saveProduct({ ...p, servingGrams: per });
      }
      const qty = unitSel === 'paq' ? q * p.packageQty : byUnits ? q * per : q;
      const por = parseInt($('#ah-por', body).value, 10) || 0;
      const expStr = $('#ah-exp', body).value;
      const now = Date.now();
      saveInv({
        productId: p.id, name: p.name, zone: z, qty, initialQty: qty, purchasedAt: now,
        expiresAt: expStr ? new Date(expStr + 'T23:00:00').getTime() : expiryFor(p, { zone: z }),
        ...(z === 'congelador' ? { frozenAt: now } : {}),
        ...(por > 0 ? { portionSize: Math.round((qty / por) * 10) / 10, portionCount: por } : {}),
      });
      if (por > 0) saveProduct({ ...p, servingGrams: Math.round((qty / por) * 10) / 10 });
      toast(`${p.name} guardado en ${ZONES[z].toLowerCase()}`);
      return true;
    };
    body.addEventListener('click', (e) => {
      const b = e.target.closest('[data-z]');
      if (b) { z = b.dataset.z; draw(); return; }
      if (e.target.closest('#ah-ok')) { if (save()) close(); return; }
      if (e.target.closest('#ah-next')) { if (save()) { close(); setTimeout(next, 300); } }
    });
    draw();
  }, { onBack });
}

// Ficha de un artículo de casa: cantidad, mover, congelar, raciones, caducidad.
export function invItemSheet(it) {
  if (!it) return;
  const p = productOf(it);
  const base = baseOf(it);
  const cat = categoryOf(p);
  sheet(it.name, (body, close) => {
    const freezeOk = canFreeze(p);
    const d = daysLeft(it.expiresAt);
    body.innerHTML = `
      <p class="muted">${invLabel(it)}</p>
      ${it.zone !== 'congelador' && d != null && d <= 2 ? `<p class="note">${freezeOk ? 'Caduca pronto: gástalo hoy o mañana, o congélalo para que no se estropee.' : 'Caduca pronto y no conviene congelarlo: intenta gastarlo hoy o mañana.'}</p>` : ''}
      <label class="field"><span>Queda (${base})</span><input class="input" id="iv-q" inputmode="decimal" value="${esc(it.qty)}"></label>
      <label class="field"><span>Caduca</span><input class="input" type="date" id="iv-exp" value="${it.expiresAt ? new Date(it.expiresAt).toISOString().slice(0, 10) : ''}"></label>
      <label class="field"><span>Dividir lo que queda en raciones</span><input class="input" id="iv-por" inputmode="numeric" placeholder="${it.portionCount ? `ahora ${it.portionCount}` : 'p. ej. 4'}"></label>
      <button class="btn primary full" id="iv-save">Guardar</button>
      <div class="quick">
        ${it.zone === 'congelador'
          ? `<button class="btn" id="iv-thaw">Descongelar (a nevera)</button>`
          : `<button class="btn" id="iv-freeze" ${freezeOk ? '' : 'disabled'}>${freezeOk ? 'Congelar' : 'No se congela'}</button>`}
        ${it.zone !== 'despensa' && it.zone !== 'congelador' ? '<button class="btn" id="iv-desp">Pasar a despensa</button>' : ''}
        ${it.zone === 'despensa' ? '<button class="btn" id="iv-nev">Pasar a nevera</button>' : ''}
        ${!it.openedAt && it.zone !== 'congelador' ? '<button class="btn" id="iv-open">Marcar abierto</button>' : ''}
      </div>
      <button class="btn danger full" id="iv-del">Se ha acabado / tirar</button>`;
    const on = (id, fn) => { const b = $(id, body); if (b) b.onclick = () => { fn(); close(); }; };
    on('#iv-save', () => {
      const qty = Number($('#iv-q', body).value.replace(',', '.')) || 0;
      if (qty <= 0) { deleteInv(it.id); toast('Quitado de casa'); return; }
      const por = parseInt($('#iv-por', body).value, 10) || 0;
      const expStr = $('#iv-exp', body).value;
      saveInv({
        ...it, qty,
        expiresAt: expStr ? new Date(expStr + 'T23:00:00').getTime() : it.expiresAt,
        ...(por > 0 ? { portionSize: Math.round((qty / por) * 10) / 10, portionCount: por } : {}),
      });
      if (por > 0 && state.products.has(it.productId)) saveProduct({ ...p, servingGrams: Math.round((qty / por) * 10) / 10 });
      toast('Guardado');
    });
    on('#iv-freeze', () => {
      saveInv({ ...it, zone: 'congelador', frozenAt: Date.now(), expiresAt: expiryFor(p, { zone: 'congelador' }) });
      toast(`${it.name} al congelador`);
    });
    on('#iv-thaw', () => {
      saveInv({ ...it, zone: 'nevera', frozenAt: null, openedAt: it.openedAt || Date.now(), expiresAt: daysFromNow(cat.thaw || 1) });
      toast(`${it.name} a la nevera: gástalo en ${cat.thaw || 1} día${(cat.thaw || 1) === 1 ? '' : 's'}`);
    });
    on('#iv-desp', () => saveInv({ ...it, zone: 'despensa' }));
    on('#iv-nev', () => saveInv({ ...it, zone: 'nevera' }));
    on('#iv-open', () => saveInv({ ...it, openedAt: Date.now(), expiresAt: Math.min(it.expiresAt || Infinity, expiryFor(p, { zone: it.zone, opened: true })) }));
    on('#iv-del', () => { deleteInv(it.id); toast('Quitado de casa'); });
  });
}
