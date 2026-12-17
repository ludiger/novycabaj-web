// AI tvorca obsahu pre novycabaj.sk
// Beží po zberači dát (scripts/fetch-data.mjs) v GitHub Actions, každú hodinu.
// Z nazbieraných dát (data/*.json) píše:
//   1. krátke zrozumiteľné zhrnutia nových oznamov obce   → data/ai.json (zhrnutia)
//   2. týždenný prehľad v piatok večer (web + Facebook)   → data/ai.json (prehlady)
// Bez kľúča ANTHROPIC_API_KEY sa nič nedeje a web beží ako doteraz.
//
// Premenné prostredia (GitHub → Settings → Secrets and variables → Actions):
//   ANTHROPIC_API_KEY          – kľúč Claude API (secret)
//   FB_PAGE_ID, FB_PAGE_TOKEN, FB_POST=1 – rovnaké ako pre zberač; prehľad ide aj na FB
//   AI_PREHLAD_TERAZ=1         – len na test: vytvorí prehľad hneď, bez čakania na piatok

import Anthropic from '@anthropic-ai/sdk';
import { betaZodOutputFormat } from '@anthropic-ai/sdk/helpers/beta/zod';
import { z } from 'zod';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const DATA = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'data');
const MODEL = 'claude-opus-5-5';
const log = (...a) => console.log('[AI]', ...a);

const readJson = (n, fb) => readFile(path.join(DATA, n), 'utf8').then(JSON.parse).catch(() => fb);
const writeJson = (n, d) => writeFile(path.join(DATA, n), JSON.stringify(d, null, 1) + '\n');

// miestny čas Bratislava
const teraz = new Date(new Date().toLocaleString('en-US', { timeZone: 'Europe/Bratislava' }));
const isoDen = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const dnes = isoDen(teraz);
const posun = (iso, dni) => { const [y, m, d] = iso.split('-').map(Number); return isoDen(new Date(y, m - 1, d + dni)); };
function tyzden(d) { // ISO týždeň, napr. 2026-W51
  const t = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
  const den = t.getUTCDay() || 7; t.setUTCDate(t.getUTCDate() + 4 - den);
  const zac = new Date(Date.UTC(t.getUTCFullYear(), 0, 1));
  return `${t.getUTCFullYear()}-W${String(Math.ceil(((t - zac) / 864e5 + 1) / 7)).padStart(2, '0')}`;
}

const SYSTEM = `Si redaktor susedského webu novycabaj.sk pre časť Nový Cabaj v obci Cabaj-Čápor (okres Nitra).
Píšeš po slovensky, so správnou diakritikou, vecne, priateľsky a jednoducho, pre bežných susedov aj starších ľudí.
Pravidlá:
- Píš výhradne z údajov, ktoré dostaneš. Nič si nedomýšľaj: žiadne dátumy, časy, mená, miesta ani čísla, ktoré v údajoch nie sú.
- Keď údaj chýba, napíš, kde ho ľudia nájdu (celý oznam na webe obce), namiesto hádania.
- Žiadne politické hodnotenia, žiadna reklama, žiadne výzvy na nákup.
- Bez hashtagov a bez emoji v texte článku.`;

const client = new Anthropic();
async function zavolaj(schema, prompt, effort, maxTokens) {
  const r = await client.beta.messages.parse({
    model: MODEL,
    max_tokens: maxTokens,
    betas: ['server-side-fallback-2026-07-01'],
    fallbacks: 'default',
    output_config: { effort, format: betaZodOutputFormat(schema) },
    system: SYSTEM,
    messages: [{ role: 'user', content: prompt }],
  });
  if (r.stop_reason === 'refusal') throw new Error('model odmietol požiadavku');
  if (r.stop_reason === 'max_tokens') throw new Error('odpoveď sa nezmestila do limitu');
  if (!r.parsed_output) throw new Error('neplatná odpoveď modelu');
  log(`model ${r.model}: ${r.usage.input_tokens} vstup, ${r.usage.output_tokens} výstup tokenov`);
  return r.parsed_output;
}

// ---------- 1. Zhrnutia nových oznamov ----------
async function zhrnutia(oznamy, ai) {
  const nove = oznamy.filter(o => !(o.id in ai.zhrnutia)).slice(0, 15);
  if (!nove.length) return;
  const vstup = nove.map(o => ({ id: o.id, nadpis: o.title, text: o.text, kategoria: o.kategoria, zverejnene: o.date, datumAkcie: o.datumAkcie }));
  const out = await zavolaj(
    z.object({ zhrnutia: z.array(z.object({ id: z.string(), zhrnutie: z.string() })) }),
    `Nové oznamy obce (JSON):\n${JSON.stringify(vstup, null, 1)}\n\n` +
    `Ku každému oznamu napíš "zhrnutie": jednu až dve krátke vety (max. 220 znakov), čo oznam znamená pre obyvateľov a či treba niečo urobiť. ` +
    `Ak údaje nepovedia viac ako samotný nadpis, vráť prázdny reťazec. Vráť všetky id zo vstupu.`,
    'low', 4000);
  const platne = new Set(nove.map(o => o.id));
  for (const z of out.zhrnutia) if (platne.has(z.id)) ai.zhrnutia[z.id] = z.zhrnutie.trim().slice(0, 300);
  for (const o of nove) if (!(o.id in ai.zhrnutia)) ai.zhrnutia[o.id] = '';
  log(`zhrnutia: ${nove.length} nových oznamov`);
}

// ---------- 2. Týždenný prehľad (piatok od 17:00) ----------
async function prehlad(oznamy, odpad, pocasie, inzeraty, ai) {
  const tyz = tyzden(teraz);
  const terazHned = process.env.AI_PREHLAD_TERAZ === '1';
  if (!terazHned && (teraz.getDay() !== 5 || teraz.getHours() < 17)) return null;
  if (ai.prehlady.some(p => p.tyzden === tyz) && !terazHned) return null;

  const tyzdenSpat = posun(dnes, -7), oTyzden = posun(dnes, 10);
  const vstup = {
    dnes,
    noveOznamy: oznamy.filter(o => o.date >= tyzdenSpat).map(o => ({ nadpis: o.title, text: o.text, zhrnutie: ai.zhrnutia[o.id] || '', kategoria: o.kategoria, novyCabaj: o.novyCabaj, datumAkcie: o.datumAkcie, zverejnene: o.date })),
    akcieDopredu: oznamy.filter(o => o.kategoria === 'akcia' && o.datumAkcie && o.datumAkcie >= dnes && o.datumAkcie <= oTyzden).map(o => ({ nadpis: o.title, datum: o.datumAkcie })),
    vyvozOdpadu: odpad.filter(w => w.date >= dnes && w.date <= oTyzden),
    pocasie: pocasie?.dni?.slice(0, 4) ?? [],
    susedia: (inzeraty?.inzeraty || []).slice(0, 5).map(a => ({ typ: a.typ, nazov: a.nazov })),
  };
  const out = await zavolaj(
    z.object({ nadpis: z.string(), odseky: z.array(z.string()), facebook: z.string() }),
    `Údaje za posledný týždeň a na najbližšie dni (JSON):\n${JSON.stringify(vstup, null, 1)}\n\n` +
    `Napíš týždenný prehľad pre web:\n` +
    `- "nadpis": krátky, výstižný, max. 70 znakov\n` +
    `- "odseky": 3 až 5 krátkych odsekov: čo nové oznámila obec (najprv to, čo sa týka Nového Cabaja), čo nás čaká (akcie, vývoz odpadu s dňom v týždni a dátumom), počasie na víkend v jednej vete, prípadne čo ponúkajú susedia.\n` +
    `- "facebook": príspevok na Facebook v tomto tvare (pravidlá popisov VYVYD):\n` +
    `  1. prvá veta: jedno emoji na začiatku, potom háčik, ktorý vzbudí zvedavosť (max. 125 znakov, bez odkazu a hashtagov, nie všeobecná fráza)\n` +
    `  2. prázdny riadok, potom 3 až 5 krátkych viet s tým najdôležitejším (jedna myšlienka na vetu, prirodzené slová, ktoré ľudia hľadajú, napr. vývoz odpadu Cabaj-Čápor)\n` +
    `  3. prázdny riadok, jedna výzva: "Všetko na jednom mieste nájdete na novycabaj.sk 👇"\n` +
    `  4. prázdny riadok, presne tieto hashtagy: #NovyCabaj #CabajCapor #Nitra\n` +
    `  Nepoužívaj frázy "v dnešnej dobe", "je dôležité", "v súčasnosti" ani vymyslené či anglické slová (checkni, followni).\n` +
    `Počasie: kod je kód WMO (0 jasno, 1–3 oblačno, 45–48 hmla, 51–67 dážď, 71–77 sneh, 80–86 prehánky, 95+ búrka), max/min v °C, zrazky je pravdepodobnosť v %. ` +
    `Keď je údajov málo, napíš kratší prehľad; nič nedopĺňaj.`,
    'medium', 8000);
  const p = { tyzden: tyz, datum: dnes, nadpis: out.nadpis.trim(), odseky: out.odseky.map(s => s.trim()).filter(Boolean), facebook: out.facebook.trim() };
  ai.prehlady = [p, ...ai.prehlady.filter(x => x.tyzden !== tyz)].slice(0, 8);
  log('prehľad:', p.nadpis);
  return p;
}

// ---------- Facebook ----------
const cistFb = v => String(v || '').trim().replace(/^["']|["']$/g, '').replace(/^access_token[\s:="]*/i, '').replace(/[\s",]+$/, '').trim();
async function naFacebook(p, ai) {
  const id = cistFb(process.env.FB_PAGE_ID), token = cistFb(process.env.FB_PAGE_TOKEN);
  if (!p || !id || !token || process.env.FB_POST !== '1' || ai.fbZverejnene.includes(p.tyzden)) return;
  if (process.env.AI_PREHLAD_TERAZ === '1') { log('FB: testovací prehľad sa na Facebook neposiela'); return; }
  const r = await fetch(`https://graph.facebook.com/v24.0/${id}/feed`, { method: 'POST', body: new URLSearchParams({ message: p.facebook, link: 'https://novycabaj.sk/#prehlad', access_token: token }) });
  if (!r.ok) { log('FB chyba', r.status, await r.text()); return; }
  ai.fbZverejnene = [...ai.fbZverejnene, p.tyzden].slice(-20);
  log('FB: prehľad zverejnený');
}

// ---------- beh ----------
if (!process.env.ANTHROPIC_API_KEY) { log('ANTHROPIC_API_KEY nie je nastavený, AI obsah preskakujem.'); process.exit(0); }
const ai = await readJson('ai.json', {});
ai.zhrnutia ??= {}; ai.prehlady ??= []; ai.fbZverejnene ??= [];
const oznamy = await readJson('oznamy.json', []);
try {
  await zhrnutia(oznamy, ai);
  // zabudnúť zhrnutia oznamov, ktoré už z webu obce zmizli
  const ids = new Set(oznamy.map(o => o.id));
  if (ids.size) for (const k of Object.keys(ai.zhrnutia)) if (!ids.has(k)) delete ai.zhrnutia[k];
  const p = await prehlad(oznamy, await readJson('odpad.json', []), await readJson('pocasie.json', null), await readJson('inzeraty.json', null), ai);
  await naFacebook(p, ai);
} catch (e) {
  if (e instanceof Anthropic.AuthenticationError) log('CHYBA: neplatný ANTHROPIC_API_KEY');
  else if (e instanceof Anthropic.RateLimitError) log('CHYBA: limit API, skúsim o hodinu');
  else if (e instanceof Anthropic.APIError) log(`CHYBA API ${e.status}: ${e.message}`);
  else log('CHYBA:', e.message);
}
await writeJson('ai.json', ai);
