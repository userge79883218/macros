// Estimación de macros con IA (Gemini a través de Firebase AI Logic, plan gratuito).
import { app } from './fb.js';

// Clave de reCAPTCHA Enterprise para App Check (Firebase la exige para usar AI Logic).
// Déjala vacía si desactivas la "aplicación obligatoria" de App Check para AI Logic.
export const APP_CHECK_SITE_KEY = '';

// Se prueban en orden: si un modelo deja de existir, se usa el siguiente.
// Modelos sin facturación (plan gratuito), del más capaz al más ligero. Si uno no existe, se prueba el siguiente.
const MODELS = ['gemini-3.8-flash', 'gemini-4-hydrogen', 'gemini-3.5-flash-lite', 'gemini-2.5-flash'];

// Errores que justifican probar con el siguiente modelo (no existe, sin cuota gratis para ese modelo, o tarda demasiado).
const RETRY_NEXT = /not found|\b404\b|not supported|does not exist|unsupported|\b429\b|quota|RESOURCE_EXHAUSTED|TIMEOUT/i;
const TIMEOUT_MS = 40000;
const withTimeout = (p) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error('TIMEOUT: la IA ha tardado más de 40 s')), TIMEOUT_MS))]);

let sdk;
async function load() {
  if (sdk) return sdk;
  const m = await import('../vendor/firebase-ai.js');
  if (APP_CHECK_SITE_KEY) {
    try {
      m.initializeAppCheck(app, { provider: new m.ReCaptchaEnterpriseProvider(APP_CHECK_SITE_KEY), isTokenAutoRefreshEnabled: true });
    } catch (e) { console.warn('App Check', e); }
  }
  const ai = m.getAI(app, { backend: new m.GoogleAIBackend() });
  sdk = { m, ai };
  return sdk;
}

const PROMPT = (text) => `Eres un nutricionista. Estima las calorías y macronutrientes de lo que comió una persona en España durante un día, a partir de su descripción.
Usa raciones típicas de España si no se indica la cantidad. Si algo es ambiguo, elige la opción más habitual.
Responde SOLO con JSON con esta forma exacta:
{"items":[{"name":"texto corto","kcal":0,"p":0,"c":0,"f":0}],"kcal":0,"p":0,"c":0,"f":0,"note":"una frase sobre lo que has supuesto"}
Donde p = proteína (g), c = carbohidratos (g), f = grasa (g), y los totales son la suma de items. Números enteros.

Descripción: """${text.slice(0, 2000)}"""`;

function parse(raw) {
  const txt = raw.trim().replace(/^```(json)?/i, '').replace(/```$/, '').trim();
  const j = JSON.parse(txt.slice(txt.indexOf('{'), txt.lastIndexOf('}') + 1));
  const n = (x) => Math.max(0, Math.round(Number(x) || 0));
  const items = (j.items || []).map((i) => ({ name: String(i.name || ''), kcal: n(i.kcal), p: n(i.p), c: n(i.c), f: n(i.f) }));
  const tot = items.reduce((a, i) => ({ kcal: a.kcal + i.kcal, p: a.p + i.p, c: a.c + i.c, f: a.f + i.f }), { kcal: 0, p: 0, c: 0, f: 0 });
  return { items, kcal: items.length ? tot.kcal : n(j.kcal), p: items.length ? tot.p : n(j.p), c: items.length ? tot.c : n(j.c), f: items.length ? tot.f : n(j.f), note: String(j.note || '') };
}

// Llama a Gemini y devuelve el JSON de la respuesta. parts = texto y, opcionalmente, imágenes.
export async function askJSON(parts) {
  const { m, ai } = await load();
  let lastErr;
  for (const name of MODELS) {
    try {
      const model = m.getGenerativeModel(ai, { model: name, generationConfig: { responseMimeType: 'application/json', temperature: 0.1 } });
      const res = await withTimeout(model.generateContent(parts));
      const txt = res.response.text().trim().replace(/^```(json)?/i, '').replace(/```$/, '').trim();
      const start = txt.search(/[[{]/);
      const end = Math.max(txt.lastIndexOf('}'), txt.lastIndexOf(']'));
      return { json: JSON.parse(txt.slice(start, end + 1)), model: name };
    } catch (e) {
      lastErr = e;
      const msg = String(e && (e.message || e));
      if (!RETRY_NEXT.test(msg)) break;
    }
  }
  throw lastErr;
}

export async function estimateDay(text) {
  const { m, ai } = await load();
  let lastErr;
  for (const name of MODELS) {
    try {
      const model = m.getGenerativeModel(ai, { model: name, generationConfig: { responseMimeType: 'application/json', temperature: 0.2 } });
      const res = await withTimeout(model.generateContent(PROMPT(text)));
      return { ...parse(res.response.text()), model: name };
    } catch (e) {
      lastErr = e;
      const msg = String(e && (e.message || e));
      if (!RETRY_NEXT.test(msg)) break;
    }
  }
  throw lastErr;
}

// Foto → JPEG reducido en base64 para mandarlo a la IA.
export function imagePart(file, maxSide = 1400) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      const k = Math.min(1, maxSide / Math.max(img.width, img.height));
      const c = document.createElement('canvas');
      c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(url);
      const data = c.toDataURL('image/jpeg', 0.85).split(',')[1];
      resolve({ inlineData: { data, mimeType: 'image/jpeg' } });
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('No se pudo leer la foto')); };
    img.src = url;
  });
}

const num = (x) => { const n = Number(String(x ?? '').replace(',', '.')); return Number.isFinite(n) && n >= 0 ? n : null; };

// Lee una tabla nutricional. Devuelve valores por 100 g/ml.
export async function readLabel(file) {
  const img = await imagePart(file);
  const prompt = `Esta foto es la tabla de información nutricional de un envase de alimento.
Devuelve SOLO JSON: {"per":"100g"|"100ml","kcal":0,"p":0,"c":0,"f":0,"serving":null,"package":null,"name":null,"ok":true}
- kcal, p (proteínas g), c (hidratos de carbono g, NO "de los cuales azúcares"), f (grasas g, NO "saturadas") POR 100 g o 100 ml.
- Si la tabla solo da valores por ración, conviértelos a 100 g usando el tamaño de la ración.
- Si solo aparece energía en kJ, conviértela a kcal (kJ / 4,184).
- serving: gramos o ml de una ración si aparece; package: contenido total del envase si aparece; name: nombre del producto si se ve.
- ok=false si no se ve una tabla nutricional legible.`;
  const { json } = await askJSON([prompt, img]);
  if (json.ok === false) throw new Error('NO_TABLE');
  return {
    per100: { kcal: Math.round(num(json.kcal) ?? 0), p: num(json.p) ?? 0, c: num(json.c) ?? 0, f: num(json.f) ?? 0 },
    liquid: json.per === '100ml',
    servingGrams: num(json.serving),
    packageQty: num(json.package),
    name: json.name || null,
  };
}

// Lee un ticket de compra (foto) o un pedido online (texto). Devuelve líneas.
export async function readReceipt({ file, text, store = '' }) {
  const prompt = `${file ? 'Esta foto es un ticket de supermercado' : 'Este texto es un pedido online o ticket de supermercado'}${store ? ` de ${store}` : ''}.
Extrae los productos comprados. Devuelve SOLO JSON: {"items":[{"raw":"texto tal cual","name":"nombre claro en español","qty":1,"size":null,"unit":null}]}
- raw: el texto de la línea tal como aparece (abreviaturas incluidas).
- name: qué producto es, sin marca si no está clara (p. ej. "pechuga de pollo", "leche semidesnatada").
- qty: número de unidades o paquetes comprados.
- size + unit: tamaño de cada paquete si aparece (p. ej. 650 y "g", 1 y "l").
- Ignora totales, descuentos, bolsas, IVA, tarjetas y puntos.`;
  const parts = [prompt];
  if (file) parts.push(await imagePart(file, 1800));
  if (text) parts.push(`Texto:\n"""${text.slice(0, 8000)}"""`);
  const { json } = await askJSON(parts);
  return (json.items || []).map((i) => ({
    raw: String(i.raw || i.name || '').trim(),
    name: String(i.name || i.raw || '').trim(),
    qty: num(i.qty) || 1,
    size: num(i.size),
    unit: i.unit ? String(i.unit).toLowerCase() : null,
  })).filter((i) => i.raw);
}

export function aiErrorText(e) {
  const msg = String(e && (e.message || e));
  const short = msg.replace(/https?:\/\/\S+/g, '').replace(/\s+/g, ' ').trim().slice(0, 160);
  const raw = ` (detalle: ${short})`;
  if (/api.*not.*enabled|has not been used|disabled|SERVICE_DISABLED|not.*configured|api-not-enabled/i.test(msg)) return 'AI Logic no está activado en Firebase: en la consola, AI Services → AI Logic → Get started → Gemini Developer API.' + raw;
  if (/app.?check|attestation|401|403|unauthenticated|permission/i.test(msg)) return 'La IA está bloqueada por App Check en Firebase: en App Check → APIs → Firebase AI Logic, quita la obligación (Unenforce).' + raw;
  if (/TIMEOUT/.test(msg)) return 'La IA ha tardado demasiado en responder. Prueba otra vez o pon los macros a mano.';
  if (/\b429\b|quota|RESOURCE_EXHAUSTED|rate.?limit/i.test(msg)) return 'Se ha agotado la cuota gratuita de la IA por ahora. Prueba más tarde o pon los macros a mano.' + raw;
  if (/Failed to fetch|NetworkError|network error|offline/i.test(msg)) return 'Sin conexión: no se puede usar la IA ahora. Puedes poner los macros a mano.';
  return `La IA no ha respondido (${short}). Puedes poner los macros a mano.`;
}
