// Pantalla Comidas: recetas, mains, sides y productos guardados.
import { state, saveMeal, deleteMeal, deleteProduct, saveProduct } from '../store.js';
import { mealMacros, macrosFor } from '../calc.js';
import { esc, $, $$, sheet, toast, fmt, macroLine, toastAction, enableSwipe, swipeWrap } from '../ui.js';
import { pickProduct, productForm } from './pickers.js';
import { TYPE_LABEL, WHEN, whenText, guessWhen } from './add.js';
import { catalogSheet, discoverSheet } from './discover.js';

let tab = 'receta';
let when = 'todas';
let migrated = false;

// Las recetas que añadiste del recetario o de los ejemplos antes de existir los momentos reciben una primera estimación.
function migrateWhen() {
  if (migrated) return;
  migrated = true;
  for (const m of state.meals.values()) {
    if (m.when === undefined && m.type === 'receta' && (m.source === 'recetario' || m.source === 'catalogo')) saveMeal({ ...m, when: guessWhen(m.name) });
  }
}

export function renderMeals(root) {
  migrateWhen();
  const draw = () => {
    const tabs = [['receta', 'Recetas'], ['main', 'Mains'], ['side', 'Sides'], ['productos', 'Productos']];
    let content;
    let filters = '';
    if (tab === 'productos') {
      const ps = [...state.products.values()].sort((a, b) => a.name.localeCompare(b.name, 'es'));
      content = ps.length
        ? `<div class="list">${ps.map((p) => swipeWrap('p:' + p.id, `<button class="row" data-pid="${esc(p.id)}"><div class="row-main"><div class="row-title">${esc(p.name)}${p.fav ? ' <span class="star">★</span>' : ''}</div><div class="row-sub">${esc(p.brand || '')}${p.brand ? ' · ' : ''}${fmt(p.per100.kcal)} kcal · P ${fmt(p.per100.p, 1)} · C ${fmt(p.per100.c, 1)} · G ${fmt(p.per100.f, 1)} / 100 g</div></div></button>`)).join('')}</div>`
        : `<p class="muted pad">Los productos que escanees o crees aparecerán aquí.</p>`;
    } else {
      const all = [...state.meals.values()].filter((m) => m.type === tab).sort((a, b) => a.name.localeCompare(b.name, 'es'));
      const none = all.filter((m) => !(m.when || []).length).length;
      const opts = [['todas', 'Todas'], ...Object.entries(WHEN), ...(none ? [['sin', 'Sin clasificar']] : [])];
      if (!opts.some(([k]) => k === when)) when = 'todas';
      const ms = all.filter((m) => when === 'todas' || (when === 'sin' ? !(m.when || []).length : (m.when || []).includes(when)));
      filters = all.length ? `<div class="chips when-chips">${opts.map(([k, v]) => `<button class="chip ${when === k ? 'on' : ''}" data-when="${k}">${v}</button>`).join('')}</div>` : '';
      const empty = {
        receta: 'Las recetas son platos cerrados (p. ej. lentejas) con sus ingredientes y raciones.',
        main: 'Los mains son la base del plato: pollo a la plancha, salmón, pasta…',
        side: 'Los sides acompañan: arroz, ensalada, salsa, pan…',
      }[tab];
      content = ms.length
        ? `<div class="list">${ms.map((m) => {
            const mm = mealMacros(m, state.products);
            const mac = m.type === 'receta' ? mm.perServing : mm.total;
            return swipeWrap('m:' + m.id, `<button class="row" data-mid="${esc(m.id)}"><div class="row-main"><div class="row-title">${esc(m.name)}</div>
              <div class="row-sub">${m.type === 'receta' ? `${m.servings === 1 ? "1 ración" : `${m.servings} raciones`} · por ración: ` : `${fmt(mm.grams)} g · `}${macroLine(mac)}</div>
              ${whenText(m) ? `<div class="row-sub when">${esc(whenText(m))}</div>` : ''}</div></button>`);
          }).join('')}</div>`
        : `<p class="muted pad">${all.length ? 'No hay ninguna con ese momento del día.' : empty}</p>`;
    }
    root.innerHTML = `
      <header class="topbar"><h1>Comidas</h1></header>
      <div class="tabs">${tabs.map(([k, v]) => `<button class="tab ${tab === k ? 'on' : ''}" data-tab="${k}">${v}</button>`).join('')}</div>
      <button class="btn primary full" id="ml-new">+ ${tab === 'productos' ? 'Nuevo producto' : tab === 'receta' ? 'Nueva receta' : `Nuevo ${TYPE_LABEL[tab].toLowerCase()}`}</button>
      ${tab === 'receta' ? `<div class="quick"><button class="btn" id="ml-cat">Más recetas</button><button class="btn" id="ml-disc">Con lo que tengo</button></div>` : ''}
      ${filters}
      <section class="card">${content}</section>
      <div class="spacer"></div>`;
  };
  enableSwipe(root, (key) => {
    const [kind, id] = [key.slice(0, 1), key.slice(2)];
    if (kind === 'm') {
      const m = state.meals.get(id);
      if (!m) return;
      deleteMeal(id);
      toastAction(`${m.name} eliminada`, 'Deshacer', () => saveMeal(m));
    } else {
      const p = state.products.get(id);
      if (!p) return;
      deleteProduct(id);
      const used = [...state.meals.values()].filter((x) => (x.items || []).some((i) => i.productId === id)).length;
      toastAction(`${p.name} eliminado${used ? ` (se usa en ${used} receta${used === 1 ? '' : 's'})` : ''}`, 'Deshacer', () => saveProduct(p));
    }
  });
  root.onclick = (e) => {
    const t = e.target.closest('[data-tab]');
    if (t) { tab = t.dataset.tab; draw(); return; }
    const w = e.target.closest('[data-when]');
    if (w) { when = w.dataset.when; draw(); return; }
    const m = e.target.closest('[data-mid]');
    if (m) { editMeal(state.meals.get(m.dataset.mid)); return; }
    const p = e.target.closest('[data-pid]');
    if (p) { editProduct(state.products.get(p.dataset.pid)); return; }
    if (e.target.closest('#ml-cat')) { catalogSheet(); return; }
    if (e.target.closest('#ml-disc')) { discoverSheet(); return; }
    if (e.target.closest('#ml-new')) {
      if (tab === 'productos') productForm({}, () => toast('Producto guardado'));
      else editMeal({ type: tab, name: '', servings: tab === 'receta' ? 2 : 1, items: [], tags: [], when: ['todas', 'sin'].includes(when) ? [] : [when] });
    }
  };
  draw();
}

function editProduct(p) {
  sheet(p.name, (body, close) => {
    body.innerHTML = `<p class="macro-preview">${macroLine(macrosFor(p.per100, 100))} por 100 g</p>
      <button class="btn full" id="ep-edit">Editar</button>
      <button class="btn danger full" id="ep-del">Eliminar</button>`;
    $('#ep-edit', body).onclick = () => { close(); productForm(p, () => toast('Guardado')); };
    $('#ep-del', body).onclick = () => {
      const used = [...state.meals.values()].filter((m) => (m.items || []).some((i) => i.productId === p.id));
      if (used.length && !confirm(`Se usa en: ${used.map((m) => m.name).join(', ')}. ¿Eliminar igualmente?`)) return;
      deleteProduct(p.id);
      close();
      toast('Eliminado');
    };
  });
}

// Editor de main / side / receta.
export function editMeal(meal) {
  const m = structuredClone(meal);
  m.items ||= [];
  m.when ||= [];
  const isRec = m.type === 'receta';
  sheet(meal.id ? `Editar ${TYPE_LABEL[m.type].toLowerCase()}` : `Nuevo ${TYPE_LABEL[m.type].toLowerCase()}`, (body, close) => {
    const draw = () => {
      const mm = mealMacros(m, state.products);
      body.innerHTML = `
        <label class="field"><span>Nombre</span><input class="input" id="em-name" value="${esc(m.name)}" placeholder="${isRec ? 'Lentejas de mamá' : m.type === 'main' ? 'Pollo a la plancha' : 'Arroz blanco'}"></label>
        <label class="field"><span>Tipo</span><select class="input" id="em-type">${Object.entries(TYPE_LABEL).map(([k, v]) => `<option value="${k}" ${k === m.type ? 'selected' : ''}>${v}</option>`).join('')}</select></label>
        <p class="field-t">Momento del día <span class="muted">(puedes elegir varios; podrás añadirla a cualquier comida igualmente)</span></p>
        <div class="chips">${Object.entries(WHEN).map(([k, v]) => `<button class="chip ${(m.when || []).includes(k) ? 'on' : ''}" data-mwhen="${k}" aria-pressed="${(m.when || []).includes(k)}">${v}</button>`).join('')}</div>
        ${isRec ? `<label class="field"><span>Raciones que salen</span><input class="input" id="em-serv" inputmode="numeric" value="${esc(m.servings)}"></label>` : ''}
        <p class="sec">Ingredientes${isRec ? ' (receta completa)' : ' (una porción)'}</p>
        <div class="list">${m.items.map((it, i) => {
          const p = state.products.get(it.productId);
          return `<div class="ing"><div class="row-main"><div class="row-title">${esc(p ? p.name : it.name || 'Producto eliminado')}</div>
            <div class="row-sub">${p ? macroLine(macrosFor(p.per100, it.grams)) : ''}</div></div>
            <input class="input small-in" inputmode="decimal" data-g="${i}" value="${esc(it.grams)}" aria-label="Gramos"><span class="unit">g</span>
            <button class="icon-btn" data-rm="${i}" aria-label="Quitar">✕</button></div>`;
        }).join('') || '<p class="muted pad">Añade los ingredientes con sus gramos.</p>'}</div>
        <button class="btn full" id="em-add">+ Añadir ingrediente</button>
        ${m.notes ? `<details class="fc-more"><summary class="small">Receta original: ingredientes y preparación</summary><pre class="notes">${esc(m.notes)}</pre></details>` : ''}
        ${m.sourceUrl ? `<p class="small"><a href="${esc(m.sourceUrl)}" target="_blank" rel="noopener">Ver la receta completa</a></p>` : ''}
        <p class="macro-preview">${isRec ? `Total: ${macroLine(mm.total)}<br>Por ración: ${macroLine(mm.perServing)}` : `${fmt(mm.grams)} g · ${macroLine(mm.total)}`}</p>
        <button class="btn primary full" id="em-save">Guardar</button>
        ${meal.id ? '<button class="btn danger full" id="em-del">Eliminar</button>' : ''}`;
    };
    const readFields = () => {
      m.name = $('#em-name', body).value;
      if ($('#em-serv', body)) m.servings = Math.max(1, Number($('#em-serv', body).value) || 1);
      $$('[data-g]', body).forEach((inp) => { m.items[Number(inp.dataset.g)].grams = Number(inp.value.replace(',', '.')) || 0; });
    };
    body.addEventListener('change', (e) => {
      if (e.target.id === 'em-type') {
        readFields();
        m.type = e.target.value;
        if (m.type === 'receta' && !(m.servings > 1)) m.servings = 2;
        close();
        editMeal(m);
      }
      if (e.target.matches('[data-g], #em-serv')) { readFields(); draw(); }
    });
    body.addEventListener('click', (e) => {
      const mw = e.target.closest('[data-mwhen]');
      if (mw) {
        readFields();
        const k = mw.dataset.mwhen;
        m.when = (m.when || []).includes(k) ? m.when.filter((x) => x !== k) : [...(m.when || []), k];
        draw();
        return;
      }
      const rm = e.target.closest('[data-rm]');
      if (rm) { readFields(); m.items.splice(Number(rm.dataset.rm), 1); draw(); return; }
      if (e.target.closest('#em-add')) {
        readFields();
        pickProduct((p) => {
          m.items.push({ productId: p.id, name: p.name, grams: p.servingGrams || 100 });
          draw();
        }, 'Añadir ingrediente');
        return;
      }
      if (e.target.closest('#em-save')) {
        readFields();
        if (!m.name.trim()) { toast('Ponle un nombre'); return; }
        if (!m.items.length) { toast('Añade al menos un ingrediente'); return; }
        m.name = m.name.trim();
        if (m.type !== 'receta') m.servings = 1;
        saveMeal(m);
        close();
        toast('Guardado');
        return;
      }
      if (e.target.closest('#em-del')) {
        if (!confirm(`¿Eliminar ${meal.name}?`)) return;
        deleteMeal(meal.id);
        close();
        toast('Eliminado');
      }
    });
    draw();
  });
}
