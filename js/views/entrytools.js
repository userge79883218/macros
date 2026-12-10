// Guardar lo comido como receta y editar los ingredientes de una comida ya apuntada.
import { state, saveMeal, updateEntry, restoreInv, addEntry, deleteEntry } from '../store.js';
import { macrosFor, sumMacros } from '../calc.js';
import { esc, $, $$, sheet, toast, macroLine } from '../ui.js';
import { pickProduct } from './pickers.js';
import { deductItems, TYPE_LABEL } from './add.js';

// Junta ingredientes repetidos sumando gramos.
function merge(items) {
  const m = new Map();
  for (const it of items) {
    if (!it.productId || !(it.grams > 0)) continue;
    const cur = m.get(it.productId);
    m.set(it.productId, { productId: it.productId, grams: Math.round(((cur?.grams || 0) + it.grams) * 10) / 10 });
  }
  return [...m.values()];
}

const prodName = (id) => state.products.get(id)?.name || 'Producto eliminado';
const itemsMacros = (items) =>
  sumMacros(items.map((it) => {
    const p = state.products.get(it.productId);
    return p ? macrosFor(p.per100, it.grams) : { kcal: 0, p: 0, c: 0, f: 0 };
  }));

function ingredientRows(items, { checks = null } = {}) {
  return items.map((it, i) => {
    const p = state.products.get(it.productId);
    return `<div class="ing">
      ${checks ? `<input type="checkbox" class="ing-check" data-chk="${i}" ${checks[i] ? 'checked' : ''} aria-label="Incluir">` : ''}
      <div class="row-main"><div class="row-title">${esc(prodName(it.productId))}</div>
        <div class="row-sub">${p ? macroLine(macrosFor(p.per100, it.grams)) : ''}</div></div>
      <input class="input small-in" inputmode="decimal" data-g="${i}" value="${esc(Math.round(it.grams * 10) / 10)}" aria-label="Gramos"><span class="unit">${p?.liquid ? 'ml' : 'g'}</span>
      ${checks ? '' : `<button class="icon-btn" data-rm="${i}" aria-label="Quitar">✕</button>`}
    </div>`;
  }).join('');
}

const readGrams = (body, items) =>
  $$('[data-g]', body).forEach((inp) => { items[Number(inp.dataset.g)].grams = Number(inp.value.replace(',', '.')) || 0; });

// Guarda las entradas de una comida del día como receta, main o side nuevo.
export function saveAsRecipeSheet(entries, defaultName = '', { replace = false } = {}) {
  const items = merge(entries.flatMap((e) => e.items || []));
  if (!items.length) { toast('Estas comidas no tienen ingredientes que guardar'); return; }
  const checks = items.map(() => true);
  let type = 'receta';
  let servings = 1;
  sheet('Guardar como receta', (body, close) => {
    const draw = (name) => {
      const chosen = items.filter((_, i) => checks[i]);
      const tot = itemsMacros(chosen);
      body.innerHTML = `
        <label class="field"><span>Nombre</span><input class="input" id="sr-name" value="${esc(name)}" placeholder="Mi bowl de pollo"></label>
        <div class="seg">${Object.entries(TYPE_LABEL).map(([k, v]) => `<button class="seg-btn ${k === type ? 'on' : ''}" data-type="${k}">${v}</button>`).join('')}</div>
        ${type === 'receta' ? `<label class="field"><span>¿Para cuántas raciones son estas cantidades?</span><input class="input" id="sr-serv" inputmode="numeric" value="${esc(servings)}"></label>` : ''}
        <p class="sec">Ingredientes</p>
        <div class="list">${ingredientRows(items, { checks })}</div>
        <p class="macro-preview">${type === 'receta' && servings > 1 ? `Total: ${macroLine(tot)}<br>Por ración: ${macroLine({ kcal: tot.kcal / servings, p: tot.p / servings, c: tot.c / servings, f: tot.f / servings })}` : macroLine(tot)}</p>
        <button class="btn primary full" id="sr-save">Guardar</button>`;
    };
    const sync = () => {
      readGrams(body, items);
      $$('[data-chk]', body).forEach((c) => (checks[Number(c.dataset.chk)] = c.checked));
      const sv = $('#sr-serv', body);
      if (sv) servings = Math.max(1, Number(sv.value) || 1);
      return $('#sr-name', body).value;
    };
    body.addEventListener('change', (e) => { if (e.target.matches('[data-g], [data-chk], #sr-serv')) draw(sync()); });
    body.addEventListener('click', (e) => {
      const t = e.target.closest('[data-type]');
      if (t) { const n = sync(); type = t.dataset.type; draw(n); return; }
      if (e.target.closest('#sr-save')) {
        const name = sync().trim();
        if (!name) { toast('Ponle un nombre'); return; }
        const chosen = items.filter((_, i) => checks[i] && items[i].grams > 0);
        if (!chosen.length) { toast('Elige al menos un ingrediente'); return; }
        const meal = saveMeal({
          type, name, servings: type === 'receta' ? servings : 1, tags: [],
          when: [...new Set(entries.map((e) => e.slot).filter(Boolean))],
          items: chosen.map((it) => ({ productId: it.productId, name: prodName(it.productId), grams: it.grams })),
        });
        if (replace) replaceWithMeal(entries, meal, chosen);
        close();
        toast(`${TYPE_LABEL[type]} "${name}" ${type === 'receta' ? 'guardada' : 'guardado'}`);
      }
    });
    draw(defaultName);
  });
}

// Sustituye en el diario las comidas usadas para crear la receta por una sola entrada de la receta.
// Lo ya descontado de casa se conserva (no se vuelve a descontar).
function replaceWithMeal(entries, meal, chosen) {
  const ids = new Set(chosen.map((c) => c.productId));
  const used = entries.filter((e) => (e.items || []).length && e.items.every((it) => ids.has(it.productId)));
  if (!used.length) return;
  const first = used.reduce((a, e) => ((e.createdAt || 0) < (a.createdAt || 0) ? e : a), used[0]);
  const servings = meal.type === 'receta' ? meal.servings || 1 : 1;
  addEntry({
    date: first.date, slot: first.slot, kind: 'meal', refId: meal.id, name: meal.name, mealType: meal.type,
    amount: servings, unit: meal.type === 'receta' ? 'ración' : '×',
    macros: itemsMacros(chosen), items: chosen.map((c) => ({ productId: c.productId, grams: c.grams })),
    deducted: used.flatMap((e) => e.deducted || []),
  });
  for (const e of used) deleteEntry(e.id);
}

// Cambia los ingredientes de una comida ya apuntada, sin tocar la receta guardada.
export function editEntryIngredients(entry) {
  const items = (entry.items || []).map((it) => ({ ...it }));
  sheet(`Ingredientes: ${entry.name}`, (body, close) => {
    const draw = () => {
      body.innerHTML = `
        <p class="muted small">Los cambios solo afectan a esta comida de hoy. ${entry.kind === 'meal' ? 'La receta guardada no se modifica.' : ''}</p>
        <div class="list">${items.length ? ingredientRows(items) : '<p class="muted pad">Sin ingredientes.</p>'}</div>
        <button class="btn full" id="ei-add">+ Añadir ingrediente</button>
        <p class="macro-preview">${macroLine(itemsMacros(items))}</p>
        <button class="btn primary full" id="ei-save">Guardar cambios</button>
        <button class="btn full" id="ei-recipe">Guardar como receta nueva</button>`;
    };
    body.addEventListener('change', (e) => { if (e.target.matches('[data-g]')) { readGrams(body, items); draw(); } });
    body.addEventListener('click', (e) => {
      const rm = e.target.closest('[data-rm]');
      if (rm) { readGrams(body, items); items.splice(Number(rm.dataset.rm), 1); draw(); return; }
      if (e.target.closest('#ei-add')) {
        readGrams(body, items);
        pickProduct((p) => { items.push({ productId: p.id, grams: p.servingGrams || 100 }); draw(); }, 'Añadir ingrediente');
        return;
      }
      if (e.target.closest('#ei-recipe')) {
        readGrams(body, items);
        saveAsRecipeSheet([{ items }], `${entry.name} (variación)`);
        return;
      }
      if (e.target.closest('#ei-save')) {
        readGrams(body, items);
        const clean = merge(items);
        if (!clean.length) { toast('Deja al menos un ingrediente o elimina la comida'); return; }
        let deducted = entry.deducted || [];
        if (deducted.length) { restoreInv(deducted); deducted = deductItems(clean); }
        const original = state.meals.get(entry.refId);
        const changed = entry.kind === 'meal' && original;
        updateEntry({
          ...entry, items: clean, macros: itemsMacros(clean), deducted,
          modified: true, ...(changed && !entry.name.endsWith('(modificada)') ? { name: `${entry.name} (modificada)` } : {}),
        });
        close();
        toast('Comida actualizada');
      }
    });
    draw();
  });
}

