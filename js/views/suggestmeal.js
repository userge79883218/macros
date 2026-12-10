// Sugerencias de recetas para una comida vacía: se ajustan a los macros que tocan
// y priorizan lo que tienes en la despensa.
import { state } from '../store.js';
import { mealMacros, scaleMacros } from '../calc.js';
import { FOODS } from '../foods.js';
import { esc, sheet, toast, fmt, macroLine } from '../ui.js';
import { logMeal, SLOTS, resetTargetDate } from './add.js';
import { allRecipes, mineOf, addRecipe } from './discover.js';
import { targetsFor, consumedFor } from './day.js';

const norm = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
const BREAKFAST = /avena|porridge|yogur|skyr|tostada|pan |pan$|huevo|tortitas|crepe|batido|smoothie|granola|fruta|platano|tortilla francesa|revuelto|muesli|cereales|bizcocho|magdalena|desayuno|requeson|queso fresco/;
const NOT_BREAKFAST = /guiso|curry|arroz|pasta|espagueti|pollo|cerdo|ternera|cordero|atun|salmon|merluza|bacalao|empedrat|lentejas|garbanzos|alubias|judiones|pizza|risotto|sopa|tzatziki|estofado|cocido|lasana|hamburguesa|chorizo|marisco|pulpo|mejillones/;
const HEAVY = /guiso|estofado|cocido|lasana|risotto|curry|pasta|espagueti|macarron|arroz|lentejas|garbanzos|alubias|pollo asado|pizza|empanada|caldo/;

// ¿Qué tienes de cada alimento? (productos propios o el básico equivalente)
function stockMap() {
  const byGeneric = new Map();
  const m = new Map();
  for (const p of state.products.values()) if (p.genericId) byGeneric.set(p.genericId, p.id);
  for (const it of state.inventory.values()) {
    if (it.zone === 'congelador' || !(it.qty > 0)) continue;
    m.set(it.productId, (m.get(it.productId) || 0) + it.qty);
  }
  const genericIdOf = new Map(FOODS.map((f) => [f.name, f.id]));
  return {
    byProduct: (pid) => m.get(pid) || 0,
    byFood: (name) => { const pid = byGeneric.get(genericIdOf.get(name)); return pid ? m.get(pid) || 0 : 0; },
  };
}

function score(mac, t) {
  const dk = (mac.kcal - t.kcal) / Math.max(t.kcal, 200);
  const dp = (mac.p - t.p) / Math.max(t.p, 15);
  return (dk > 0 ? 2 : 1) * dk * dk + (dp < 0 ? 3 : 0.3) * dp * dp
    + 0.3 * ((mac.c - t.c) / Math.max(t.c, 30)) ** 2 + 0.3 * ((mac.f - t.f) / Math.max(t.f, 10)) ** 2;
}

export async function suggestFor(slot, date = state.date) {
  const dayT = targetsFor(date);
  const done = consumedFor(date);
  const rem = { kcal: Math.max(0, dayT.kcal - done.kcal), p: Math.max(0, dayT.p - done.p), c: Math.max(0, dayT.c - done.c), f: Math.max(0, dayT.f - done.f) };
  // Lo que queda del día se reparte entre las comidas que aún están vacías.
  const SHARE = { desayuno: 0.25, comida: 0.35, snacks: 0.12, cena: 0.3 };
  const filled = new Set(state.weekDiary.filter((e) => e.date === date).map((e) => e.slot));
  const empty = Object.keys(SHARE).filter((k) => k === slot || !filled.has(k));
  const frac = SHARE[slot] / empty.reduce((a, k) => a + SHARE[k], 0);
  const target = empty.length > 1
    ? { kcal: rem.kcal * frac, p: rem.p * frac, c: rem.c * frac, f: rem.f * frac }
    : rem;
  const stock = stockMap();
  const all = await allRecipes();
  const seen = new Set();
  const cands = [];
  // Tus comidas (recetas y mains) y el resto de recetas, sin repetir.
  for (const m of state.meals.values()) {
    if (m.type === 'side' || !(m.items || []).length) continue;
    const mm = mealMacros(m, state.products);
    const per = m.type === 'receta' ? mm.perServing : mm.total;
    const perItems = (m.items || []).map((it) => ({ name: state.products.get(it.productId)?.name || 'Ingrediente', g: it.grams / (m.type === 'receta' ? Math.max(1, m.servings || 1) : 1), have: stock.byProduct(it.productId) }));
    cands.push({ name: m.name, meal: m, per, perItems, ings: (m.items || []).length });
    seen.add(norm(m.name));
  }
  for (const r of all) {
    if (r.type === 'side' || seen.has(norm(r.name)) || mineOf(r)) continue;
    const perItems = r.items.map(([food, g]) => ({ name: food, g: g / Math.max(1, r.servings), have: stock.byFood(food) }));
    cands.push({ name: r.name, recipe: r, per: r.perServing, perItems, ings: r.items.length });
  }
  const out = [];
  for (const c of cands) {
    if (!(c.per.kcal > 0)) continue;
    const n = norm(c.name);
    let best = null;
    for (const x of [0.5, 0.75, 1, 1.25, 1.5, 2]) {
      const mac = scaleMacros(c.per, x);
      const s = score(mac, target);
      if (!best || s < best.s) best = { x, mac, s };
    }
    // Lo que tienes en casa: proporción (por peso) de ingredientes cubiertos.
    const tot = c.perItems.reduce((a, i) => a + i.g * best.x, 0) || 1;
    const covered = c.perItems.reduce((a, i) => a + Math.min(i.have, i.g * best.x), 0);
    const haveFrac = covered / tot;
    const haveCount = c.perItems.filter((i) => i.have >= i.g * best.x * 0.8).length;
    let s = best.s - 0.6 * haveFrac - (c.meal ? 0.15 : 0);
    const w = c.meal?.when || [];
    if (w.length) s += w.includes(slot) ? -0.4 : 0.8; // lo que tú clasificaste manda
    else if (slot === 'desayuno') s += BREAKFAST.test(n) && !NOT_BREAKFAST.test(n) ? -0.3 : 1.5;
    else if (slot === 'snacks') s += BREAKFAST.test(n) && !HEAVY.test(n) ? -0.2 : 0.4;
    else s += BREAKFAST.test(n) && !HEAVY.test(n) ? 0.6 : 0;
    out.push({ ...c, x: best.x, mac: best.mac, s, haveFrac, haveCount });
  }
  out.sort((a, b) => a.s - b.s);
  return { target, list: out.slice(0, 8) };
}

function addSuggestion(c, slot) {
  const meal = c.meal || addRecipe(c.recipe);
  resetTargetDate();
  logMeal(meal, slot, c.x, {}, { deduct: true });
  toast(`${c.name} añadido`);
}

const portion = (c) => (c.recipe?.type === 'main' || c.meal?.type === 'main' ? `×${fmt(c.x, 2)}` : `${fmt(c.x, 2)} ${c.x === 1 ? 'ración' : 'raciones'}`);

// Detalle de una sugerencia: ingredientes marcados según lo que tienes.
function detailSheet(c, slot, back) {
  sheet(c.name, (body, close) => {
    const rows = c.perItems.map((i) => {
      const need = i.g * c.x;
      const ok = i.have >= need * 0.8;
      const part = !ok && i.have > 0;
      return { ...i, need, ok, part };
    });
    const have = rows.filter((r) => r.ok).length;
    const steps = c.recipe?.steps || [];
    body.innerHTML = `
      <p class="muted small">${portion(c)} · ${fmt(c.mac.kcal)} kcal</p>
      <div class="mtiles">
        <div class="mtile p"><b>Proteína</b><span>${fmt(c.mac.p, 1)} g</span></div>
        <div class="mtile c"><b>Carbohidratos</b><span>${fmt(c.mac.c, 1)} g</span></div>
        <div class="mtile f"><b>Grasa</b><span>${fmt(c.mac.f, 1)} g</span></div>
      </div>
      <div class="sg-head"><b>Ingredientes</b><span>Tienes ${have} de ${rows.length}</span></div>
      <div class="sg-ings">${rows.map((r) => `<div class="sg-ing ${r.ok ? 'have' : r.part ? 'part' : 'miss'}">
        <span class="sg-mark" aria-label="${r.ok ? 'Lo tienes' : r.part ? 'Te falta una parte' : 'No lo tienes'}">${r.ok ? '✓' : r.part ? '½' : ''}</span>
        <span class="sg-name">${esc(r.name)}</span>
        <span class="sg-g">${fmt(r.need, 0)} g${r.part ? ` <small>(tienes ${fmt(r.have, 0)} g)</small>` : ''}</span>
      </div>`).join('')}</div>
      <p class="muted small pad-x">Verde: lo tienes · Naranja: te falta una parte · Vacío: no lo tienes</p>
      ${steps.length ? `<div class="sg-head"><b>Preparación</b></div><ol class="sg-steps">${steps.map((x) => `<li>${esc(x)}</li>`).join('')}</ol>` : ''}
      <div class="sheet-foot"><button class="btn primary full" id="sg-add" style="margin:0">Añadir a ${SLOTS[slot].toLowerCase()}</button></div>`;
    body.querySelector('#sg-add').onclick = () => { close(); addSuggestion(c, slot); };
  }, { onBack: back });
}

export function suggestSheet(slot, cached) {
  sheet(`Sugerencias para ${SLOTS[slot].toLowerCase()}`, async (body, close) => {
    body.innerHTML = '<p class="muted pad">Buscando recetas…</p>';
    const res = cached || await suggestFor(slot);
    const { target, list } = res;
    if (target.kcal < 80) {
      body.innerHTML = '<p class="note">Ya has cubierto lo de hoy: no hace falta más.</p>';
      return;
    }
    body.innerHTML = `
      <p class="muted small">Para ${SLOTS[slot].toLowerCase()} te tocan unos <b>${macroLine(target)}</b>. Primero lo que mejor encaja con lo que tienes en la despensa. Toca una receta para ver sus ingredientes.</p>
      ${list.map((c, i) => `<div class="idea tappable" data-sgo="${i}">
        <div class="row-title">${esc(c.name)} <span class="muted">›</span></div>
        <div class="row-sub">${portion(c)} · ${macroLine(c.mac)}</div>
        <div class="row-sub ${c.haveFrac >= 0.7 ? 'ok-t' : 'muted'}">${c.haveCount === c.ings ? 'Tienes todos los ingredientes' : c.haveCount ? `Tienes ${c.haveCount} de ${c.ings} ingredientes` : 'Tendrías que comprar los ingredientes'}</div>
        <button class="btn small-b" data-sg="${i}">Añadir</button>
      </div>`).join('')}`;
    body.onclick = (e) => {
      const b = e.target.closest('[data-sg]');
      if (b) { close(); addSuggestion(list[Number(b.dataset.sg)], slot); return; }
      const o = e.target.closest('[data-sgo]');
      if (o) { close(); setTimeout(() => detailSheet(list[Number(o.dataset.sgo)], slot, () => suggestSheet(slot, res)), 50); }
    };
  });
}
