// Recetas: catálogo inicial y "Descubrir" con Spoonacular según lo que tienes en casa.
import { guessWhen } from './add.js';
import { state, saveProduct, saveMeal, saveProfile, deleteMeal } from '../store.js';
import { FOODS } from '../foods.js';
import { CATALOG } from '../catalog.js';
import { esc, $, sheet, toast, fmt, macroLine } from '../ui.js';

// ---------- Catálogo inicial ----------
function genericProduct(name) {
  const f = FOODS.find((x) => x.name === name);
  if (!f) return null;
  const have = [...state.products.values()].find((p) => p.genericId === f.id);
  if (have) return have;
  const { id, generic, ...rest } = f;
  return saveProduct({ ...rest, genericId: id, source: 'generic' });
}

function addFromCatalog([name, type, servings, tags, ings]) {
  const items = ings.map(([food, grams]) => { const p = genericProduct(food); return p ? { productId: p.id, name: p.name, grams } : null; }).filter(Boolean);
  return saveMeal({ type, name, servings, items, source: 'catalogo', when: type === 'receta' ? guessWhen(name) : [] });
}

const TYPE_TXT = { receta: 'Receta', main: 'Main', side: 'Side' };
const foodsByName = () => new Map(FOODS.map((f) => [f.name, f]));
const norm = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');

function macrosOf(ings, servings, foods = foodsByName()) {
  const t = ings.reduce((a, [food, g]) => {
    const f = foods.get(food);
    if (!f) return a;
    const k = g / 100;
    return { kcal: a.kcal + f.per100.kcal * k, p: a.p + f.per100.p * k, c: a.c + f.per100.c * k, f: a.f + f.per100.f * k };
  }, { kcal: 0, p: 0, c: 0, f: 0 });
  const n = Math.max(1, servings);
  return { kcal: Math.round(t.kcal / n), p: Math.round(t.p / n), c: Math.round(t.c / n), f: Math.round(t.f / n) };
}

// Mi recetario: se descarga la primera vez que se abre (recetario.json).
let recetario = null;
export async function loadRecetario() {
  if (recetario) return recetario;
  const res = await fetch('./recetario.json');
  recetario = await res.json();
  return recetario;
}

function addFromRecetario(r) {
  const items = r.items.map(([food, grams]) => { const p = genericProduct(food); return p ? { productId: p.id, name: p.name, grams } : null; }).filter(Boolean);
  const notes = [
    'Ingredientes:', ...r.ingredients.map((t) => `• ${t}`), '',
    'Preparación:', ...r.steps.map((t, i) => `${i + 1}. ${t}`),
    ...(r.tips.length ? ['', ...r.tips] : []),
    ...(r.note ? ['', `Nota: ${r.note}`] : []),
  ].join('\n');
  return saveMeal({ type: 'receta', name: r.name, servings: r.servings, tags: [], items, notes, source: 'recetario', recetarioId: r.id, sourceUrl: '', when: guessWhen(r.name) });
}

// Todas las recetas (las de ejemplo y las del recetario) en una sola lista, sin apartados.
export async function allRecipes() {
  const foods = foodsByName();
  const rec = await loadRecetario().catch(() => []);
  const fromCat = CATALOG.map((r, i) => ({ key: 'c' + i, kind: 'catalog', idx: i, name: r[0], type: r[1], servings: r[2],
    items: r[4], ingredients: r[4].map(([f, g]) => `${g} g de ${f.toLowerCase()}`), steps: [], tips: [], note: '', source: '' }));
  const fromRec = rec.map((r) => ({ ...r, key: 'r' + r.id, kind: 'recetario', type: 'receta' }));
  const all = [...fromCat, ...fromRec];
  for (const r of all) r.perServing = macrosOf(r.items, r.servings, foods);
  return all.sort((a, b) => a.name.localeCompare(b.name, 'es'));
}

// ¿Ya está en tus comidas?
export function mineOf(r) {
  for (const m of state.meals.values()) {
    if (r.kind === 'recetario' && m.recetarioId === r.id) return m;
    if (r.kind === 'catalog' && m.name.toLowerCase() === r.name.toLowerCase()) return m;
  }
  return null;
}

export function addRecipe(r) {
  return r.kind === 'catalog' ? addFromCatalog(CATALOG[r.idx]) : addFromRecetario(r);
}

// Ventana aparte con todas las recetas: se añaden una a una a tus comidas.
export function catalogSheet() {
  const open = new Set();
  let q = '';
  let list = null;
  sheet('Recetas', (body) => {
    const draw = async () => {
      if (!list) {
        body.innerHTML = '<p class="muted pad">Cargando recetas…</p>';
        list = await allRecipes();
      }
      const t = norm(q);
      const shown = list.filter((r) => !t || norm(r.name + ' ' + r.ingredients.join(' ')).includes(t));
      const added = list.filter((r) => mineOf(r)).length;
      const keepFocus = document.activeElement?.id === 'rc-q';
      body.innerHTML = `
        <input type="search" class="input" id="rc-q" placeholder="Buscar receta o ingrediente…" value="${esc(q)}">
        <p class="muted small">${shown.length} recetas · ${added} en tus comidas. Los macros son estimados a partir de los ingredientes.</p>
        <div class="list">${shown.slice(0, 120).map((r) => {
          const has = mineOf(r);
          const m = r.perServing;
          const isOpen = open.has(r.key);
          return `<div class="cat-item">
            <div class="cat-top"><div class="row-main"><div class="row-title">${esc(r.name)}</div>
              <div class="row-sub">${r.type === 'receta' ? `${r.servings === 1 ? '1 ración' : `${r.servings} raciones`} · por ración: ` : ''}${macroLine(m)}</div></div>
              <button class="icon-btn fold-btn ${isOpen ? 'on' : ''}" data-cfold="${esc(r.key)}" aria-label="Ver receta">⌄</button></div>
            ${isOpen ? `<div class="fold">
              <p class="small"><b>Ingredientes</b></p>${r.ingredients.map((x) => `<div class="fold-row"><span>${esc(x)}</span></div>`).join('')}
              ${r.steps.length ? `<p class="small"><b>Preparación</b></p><ol class="steps-help">${r.steps.map((x) => `<li>${esc(x)}</li>`).join('')}</ol>` : ''}
              ${r.tips.map((x) => `<p class="small muted">${esc(x)}</p>`).join('')}
              ${r.note ? `<p class="small muted">${esc(r.note)}</p>` : ''}
            </div>` : ''}
            ${has ? `<div class="cat-actions"><span class="pill ok">En tus comidas</span><button class="link danger-t" data-cdel="${esc(has.id)}">Quitar</button></div>`
              : `<button class="btn small-b" data-cadd="${esc(r.key)}">+ Añadir a mis comidas</button>`}
          </div>`;
        }).join('')}</div>
        ${shown.length > 120 ? '<p class="muted small center">Hay más: busca por nombre o ingrediente.</p>' : ''}`;
      const qi = $('#rc-q', body);
      qi.oninput = () => { q = qi.value; clearTimeout(qi._t); qi._t = setTimeout(draw, 250); };
      if (keepFocus) { qi.focus(); qi.setSelectionRange(q.length, q.length); }
    };
    body.onclick = (e) => {
      const f = e.target.closest('[data-cfold]');
      if (f) { const k = f.dataset.cfold; open.has(k) ? open.delete(k) : open.add(k); draw(); return; }
      const a = e.target.closest('[data-cadd]');
      if (a) { const r = list.find((x) => x.key === a.dataset.cadd); addRecipe(r); toast(`${r.name} añadida`); draw(); return; }
      const d = e.target.closest('[data-cdel]');
      if (d) { deleteMeal(d.dataset.cdel); toast('Quitada de tus comidas'); setTimeout(draw, 50); }
    };
    draw();
  });
}

// ---------- Spoonacular ----------
const ES_EN = [
  [/pollo|chicken/, 'chicken'], [/pavo/, 'turkey'], [/ternera|vacuno|beef/, 'beef'], [/cerdo|lomo/, 'pork'], [/salm[oó]n/, 'salmon'],
  [/at[uú]n/, 'tuna'], [/merluza|bacalao|pescado blanco/, 'white fish'], [/gamba|langostino/, 'shrimp'], [/huevo/, 'eggs'],
  [/arroz/, 'rice'], [/pasta|macarr|espagueti/, 'pasta'], [/noodle/, 'noodles'], [/patata/, 'potatoes'], [/boniato/, 'sweet potato'],
  [/lentej/, 'lentils'], [/garbanzo/, 'chickpeas'], [/alubia/, 'beans'], [/quinoa/, 'quinoa'], [/avena/, 'oats'], [/pan\b|wrap|tortilla de trigo/, 'bread'],
  [/tomate/, 'tomato'], [/cebolla/, 'onion'], [/ajo/, 'garlic'], [/pimiento/, 'bell pepper'], [/calabac/, 'zucchini'], [/berenjena/, 'eggplant'],
  [/br[oó]coli/, 'broccoli'], [/espinaca/, 'spinach'], [/lechuga/, 'lettuce'], [/zanahoria/, 'carrot'], [/champi/, 'mushrooms'], [/pepino/, 'cucumber'],
  [/pl[aá]tano/, 'banana'], [/manzana/, 'apple'], [/fresa/, 'strawberries'], [/ar[aá]ndano/, 'blueberries'], [/aguacate/, 'avocado'], [/lim[oó]n/, 'lemon'],
  [/yogur/, 'yogurt'], [/leche/, 'milk'], [/queso/, 'cheese'], [/mozzarella/, 'mozzarella'], [/nata/, 'cream'], [/mantequilla de cacahuete|crema de cacahuete/, 'peanut butter'],
  [/aceite/, 'olive oil'], [/tofu/, 'tofu'], [/jam[oó]n/, 'ham'], [/chorizo/, 'chorizo'], [/bacon|beicon/, 'bacon'],
];
const toEnglish = (name) => {
  const n = name.toLowerCase();
  const hit = ES_EN.find(([re]) => re.test(n));
  return hit ? hit[1] : n.replace(/\(.*?\)/g, '').trim();
};

const cache = {
  get(k) { try { const v = JSON.parse(localStorage.getItem('sp:' + k)); return v && Date.now() - v.t < 7 * 864e5 ? v.d : null; } catch { return null; } },
  set(k, d) { try { localStorage.setItem('sp:' + k, JSON.stringify({ t: Date.now(), d })); } catch {} },
};

async function sp(path, params) {
  const key = state.profile?.spoonKey;
  const q = new URLSearchParams({ ...params, apiKey: key }).toString();
  const ck = path + '?' + new URLSearchParams(params).toString();
  const hit = cache.get(ck);
  if (hit) return hit;
  const res = await fetch(`https://api.spoonacular.com${path}?${q}`);
  if (res.status === 401) throw new Error('KEY');
  if (res.status === 402) throw new Error('QUOTA');
  if (!res.ok) throw new Error('HTTP ' + res.status);
  const data = await res.json();
  cache.set(ck, data);
  return data;
}
const spError = (e) => (e.message === 'KEY' ? 'La clave de Spoonacular no es válida.' : e.message === 'QUOTA' ? 'Has gastado la cuota gratuita de hoy de Spoonacular. Vuelve mañana.' : 'No se ha podido conectar con Spoonacular.');

function keySheet(then) {
  sheet('Clave de Spoonacular', (body, close) => {
    body.innerHTML = `
      <p class="small">Para buscar recetas nuevas con lo que tienes uso Spoonacular, que es gratis con una clave personal:</p>
      <ol class="steps-help"><li>Entra en <b>spoonacular.com/food-api/console</b> y crea una cuenta (plan gratis, sin tarjeta).</li>
        <li>En <b>Profile</b> copia tu <b>API Key</b> y pégala aquí.</li></ol>
      <label class="field"><span>API Key</span><input class="input" id="sk-key" value="${esc(state.profile?.spoonKey || '')}" autocomplete="off"></label>
      <button class="btn primary full" id="sk-save">Guardar</button>`;
    $('#sk-save', body).onclick = () => {
      const k = $('#sk-key', body).value.trim();
      if (k.length < 10) { toast('Pega la clave completa'); return; }
      saveProfile({ ...state.profile, spoonKey: k });
      close();
      setTimeout(then, 300);
    };
  });
}

export function discoverSheet() {
  if (!state.profile?.spoonKey) { keySheet(discoverSheet); return; }
  const have = [...new Set([...state.inventory.values()].filter((i) => i.zone !== 'congelador' && i.qty > 0)
    .map((i) => toEnglish(state.products.get(i.productId)?.name || i.name)))].slice(0, 12);
  sheet('Descubrir recetas', (body) => {
    body.innerHTML = `
      <p class="muted small">${have.length ? `Con lo que tienes en casa: ${esc(have.join(', '))}.` : 'Tu despensa está vacía: añade la compra para que busque con lo que tienes.'}</p>
      <div class="search-bar"><input class="input" id="dc-q" placeholder="O escribe ingredientes (en inglés): chicken, rice"></div>
      <button class="btn primary full" id="dc-go">Buscar recetas</button>
      <div id="dc-list"></div>
      <button class="link full" id="dc-key">Cambiar la clave de Spoonacular</button>`;
    const list = $('#dc-list', body);
    let results = [];
    const go = async () => {
      const typed = $('#dc-q', body).value.trim();
      const ingredients = typed || have.join(',');
      if (!ingredients) { toast('Escribe algún ingrediente'); return; }
      list.innerHTML = '<p class="muted pad">Buscando…</p>';
      try {
        results = await sp('/recipes/findByIngredients', { ingredients, number: 12, ranking: 2, ignorePantry: true });
        list.innerHTML = results.length ? `<div class="list">${results.map((r, i) => `<button class="row" data-sp="${i}">
            ${r.image ? `<img class="sp-img" src="${esc(r.image)}" alt="">` : ''}
            <div class="row-main"><div class="row-title">${esc(r.title)}</div>
            <div class="row-sub">Usa ${r.usedIngredientCount} de tus ingredientes · faltan ${r.missedIngredientCount}</div></div></button>`).join('')}</div>`
          : '<p class="muted pad">Sin resultados.</p>';
      } catch (e) { list.innerHTML = `<p class="note">${esc(spError(e))}</p>`; }
    };
    $('#dc-go', body).onclick = go;
    $('#dc-key', body).onclick = () => keySheet(() => {});
    list.onclick = (e) => { const b = e.target.closest('[data-sp]'); if (b) recipeSheet(results[Number(b.dataset.sp)]); };
  });
}

function nutrient(info, name) {
  return info.nutrition?.nutrients?.find((n) => n.name === name)?.amount || 0;
}

function recipeSheet(r) {
  sheet(r.title, async (body, close) => {
    body.innerHTML = '<p class="muted pad">Cargando receta…</p>';
    let info;
    try { info = await sp(`/recipes/${r.id}/information`, { includeNutrition: true }); }
    catch (e) { body.innerHTML = `<p class="note">${esc(spError(e))}</p>`; return; }
    const per = { kcal: Math.round(nutrient(info, 'Calories')), p: Math.round(nutrient(info, 'Protein')), c: Math.round(nutrient(info, 'Carbohydrates')), f: Math.round(nutrient(info, 'Fat')) };
    const weight = info.nutrition?.weightPerServing?.amount || 300;
    const ings = (info.extendedIngredients || []).map((i) => {
      const m = i.measures?.metric;
      return `${m ? `${fmt(m.amount, 1)} ${m.unitShort} ` : ''}${i.nameClean || i.name}`;
    });
    body.innerHTML = `
      ${info.image ? `<img class="prod-img" src="${esc(info.image)}" alt="">` : ''}
      <p class="macro-preview">Por ración (${fmt(weight)} g): ${macroLine(per)}</p>
      <p class="muted small">${info.servings} raciones · ${info.readyInMinutes || '?'} min</p>
      <p class="sec">Ingredientes</p>
      <ul class="ing-list">${ings.map((t) => `<li>${esc(t)}</li>`).join('')}</ul>
      ${info.sourceUrl ? `<p class="small"><a href="${esc(info.sourceUrl)}" target="_blank" rel="noopener">Ver la receta completa</a></p>` : ''}
      <button class="btn primary full" id="rs-save">Guardar en mis recetas</button>`;
    $('#rs-save', body).onclick = () => {
      const k = 100 / weight;
      const prod = saveProduct({
        name: `${info.title} (ración)`, brand: 'Spoonacular', source: 'spoonacular',
        per100: { kcal: Math.round(per.kcal * k), p: Math.round(per.p * k * 10) / 10, c: Math.round(per.c * k * 10) / 10, f: Math.round(per.f * k * 10) / 10 },
        servingGrams: weight,
      });
      saveMeal({
        type: 'receta', name: info.title, servings: info.servings || 1, tags: [], source: 'spoonacular', sourceUrl: info.sourceUrl || '',
        notes: ings.join('\n'), items: [{ productId: prod.id, name: prod.name, grams: Math.round(weight * (info.servings || 1)) }],
      });
      close();
      toast('Receta guardada en Comidas');
    };
  });
}
