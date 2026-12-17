// AI tvorca obsahu pre novycabaj.sk
// Beží po zberači dát (scripts/fetch-data.mjs) v GitHub Actions, každú hodinu.
// Z nazbieraných dát (data/*.json) píše:
//   1. krátke zrozumiteľné zhrnutia nových oznamov obce   → data/ai.json (zhrnutia)
//   2. týždenný prehľad v piatok od 17:00 (web + Facebook)
//   3. remeselník týždňa v pondelok od 8:00 (web + Facebook)
//   4. zrozumiteľný text k výstrahám SHMÚ (web)
//   5. pozvánky na pripravované akcie (web)
//   6. mesačný súhrn z obce, 1. deň v mesiaci od 9:00 (web + Facebook)
//   Meniny (data/meniny.json) zobrazuje web bez AI.
// Bez kľúča ANTHROPIC_API_KEY sa nič nedeje a web beží ako doteraz.
//
// Premenné prostredia (GitHub → Settings → Secrets and variables → Actions):
//   ANTHROPIC_API_KEY          – kľúč Claude API (secret)
//   FB_PAGE_ID, FB_PAGE_TOKEN, FB_POST=1 – rovnaké ako pre zberač; prehľad ide aj na FB
//   AI_PREHLAD_TERAZ=1         – len na test: vytvorí všetko hneď a nič neposiela na Facebook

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

// spoločné pravidlá pre príspevky na Facebook (pravidlá popisov VYVYD)
const FB_PRAVIDLA = (vyzva, kotva) =>
  `- "facebook": príspevok na Facebook v tomto tvare:\n` +
  `  1. prvá veta: jedno emoji na začiatku, potom háčik, ktorý vzbudí zvedavosť (max. 125 znakov, bez odkazu a hashtagov, nie všeobecná fráza)\n` +
  `  2. prázdny riadok, potom 3 až 5 krátkych viet s tým najdôležitejším (jedna myšlienka na vetu, prirodzené slová, ktoré ľudia hľadajú, napr. ${kotva})\n` +
  `  3. prázdny riadok, jedna výzva: "${vyzva}"\n` +
  `  4. prázdny riadok, presne tieto hashtagy: #NovyCabaj #CabajCapor #Nitra\n` +
  `  Nepoužívaj frázy "v dnešnej dobe", "je dôležité", "v súčasnosti" ani vymyslené či anglické slová (checkni, followni).\n`;
const POCASIE_KODY = `Počasie: kod je kód WMO (0 jasno, 1–3 oblačno, 45–48 hmla, 51–67 dážď, 71–77 sneh, 80–86 prehánky, 95+ búrka), max/min v °C, zrazky je pravdepodobnosť v %.`;
const CLANOK = z.object({ nadpis: z.string(), odseky: z.array(z.string()), facebook: z.string() });
const upravClanok = (out, extra) => ({ ...extra, nadpis: out.nadpis.trim(), odseky: out.odseky.map(s => s.trim()).filter(Boolean), facebook: out.facebook.trim() });
const test = process.env.AI_PREHLAD_TERAZ === '1'; // ručný test: všetko vytvoriť hneď, nič neposielať na FB
const meninyDna = (meniny, iso) => meniny?.dni?.[iso.slice(5)] || [];

// ---------- 2. Týždenný prehľad (piatok od 17:00) ----------
async function prehlad(d, ai) {
  const tyz = tyzden(teraz);
  if (!test && (teraz.getDay() !== 5 || teraz.getHours() < 17 || ai.prehlady.some(p => p.tyzden === tyz))) return null;
  const tyzdenSpat = posun(dnes, -7), oTyzden = posun(dnes, 10);
  const vstup = {
    dnes,
    noveOznamy: d.oznamy.filter(o => o.date >= tyzdenSpat).map(o => ({ nadpis: o.title, text: o.text, zhrnutie: ai.zhrnutia[o.id] || '', kategoria: o.kategoria, novyCabaj: o.novyCabaj, datumAkcie: o.datumAkcie, zverejnene: o.date })),
    akcieDopredu: d.oznamy.filter(o => o.kategoria === 'akcia' && o.datumAkcie && o.datumAkcie >= dnes && o.datumAkcie <= oTyzden).map(o => ({ nadpis: o.title, datum: o.datumAkcie })),
    vyvozOdpadu: d.odpad.filter(w => w.date >= dnes && w.date <= oTyzden),
    pocasie: d.pocasie?.dni?.slice(0, 4) ?? [],
    vystrahySHMU: d.vystrahy.map(v => ({ typ: v.typ, stupen: v.stupen, od: v.od, do: v.do })),
    meninyCezVikend: [1, 2, 3].map(k => ({ datum: posun(dnes, k), mena: meninyDna(d.meniny, posun(dnes, k)) })),
    susedia: (d.inzeraty?.inzeraty || []).slice(0, 5).map(a => ({ typ: a.typ, nazov: a.nazov })),
  };
  const out = await zavolaj(CLANOK,
    `Údaje za posledný týždeň a na najbližšie dni (JSON):\n${JSON.stringify(vstup, null, 1)}\n\n` +
    `Napíš týždenný prehľad pre web:\n` +
    `- "nadpis": krátky, výstižný, max. 70 znakov\n` +
    `- "odseky": 3 až 6 krátkych odsekov: čo nové oznámila obec (najprv to, čo sa týka Nového Cabaja), čo nás čaká (akcie, vývoz odpadu s dňom v týždni a dátumom), počasie na víkend v jednej vete (a výstrahy SHMÚ, ak sú), kto má cez víkend meniny, prípadne čo ponúkajú susedia.\n` +
    FB_PRAVIDLA('Všetko na jednom mieste nájdete na novycabaj.sk 👇', 'vývoz odpadu Cabaj-Čápor') +
    `${POCASIE_KODY} Keď je údajov málo, napíš kratší prehľad; nič nedopĺňaj.`,
    'medium', 8000);
  const p = upravClanok(out, { tyzden: tyz, datum: dnes });
  ai.prehlady = [p, ...ai.prehlady.filter(x => x.tyzden !== tyz)].slice(0, 8);
  log('prehľad:', p.nadpis);
  return { kluc: 'prehlad:' + tyz, text: p.facebook, link: 'https://novycabaj.sk/#prehlad' };
}

// ---------- 3. Remeselník týždňa (pondelok od 8:00) ----------
async function remeselnik(d, ai) {
  const tyz = tyzden(teraz);
  if (!test && (teraz.getDay() !== 1 || teraz.getHours() < 8 || ai.remeselnik?.tyzden === tyz)) return null;
  const hodn = r => parseFloat(String(r.hodnotenie).replace(',', '.')) || 0;
  // len firmy bez hodnotenia alebo s hodnotením aspoň 4,0
  const zoznam = (d.remeselnici?.zaznamy || []).filter(r => (r.telefon || r.odkaz) && (!r.hodnotenie || hodn(r) >= 4));
  if (!zoznam.length) return null;
  // poradie: najprv firmy z Nového Cabaja, potom s hodnotením, potom ostatné; nikto sa neopakuje, kým sa neprejde celý zoznam
  const skore = r => (r.novyCabaj ? 2 : 0) + (r.hodnotenie ? 1 : 0);
  let ostava = zoznam.filter(r => !ai.remeselniciBoli.includes(r.nazov));
  if (!ostava.length) { ai.remeselniciBoli = []; ostava = zoznam; }
  const r = ostava.sort((a, b) => skore(b) - skore(a))[0];
  const out = await zavolaj(CLANOK,
    `Firma zo zoznamu remeselníkov a služieb na webe (JSON, verejné údaje z Google Máp):\n${JSON.stringify({ nazov: r.nazov, kategoria: r.kategoria, cinnost: r.cinnost, adresa: r.adresa, obec: 'Cabaj-Čápor', novyCabaj: r.novyCabaj, telefon: r.telefon, hodnotenieGoogle: r.hodnotenie }, null, 1)}\n\n` +
    `Napíš krátke predstavenie do rubriky „Remeselník týždňa“:\n` +
    `- "nadpis": názov firmy a čím sa zaoberá, max. 70 znakov\n` +
    `- "odseky": 2 krátke odseky: čo firma robí a s čím vie susedom pomôcť (len podľa činnosti, žiadne vymyslené služby, ceny ani roky pôsobenia); kde sídli, telefón a hodnotenie na Google, ak je uvedené (napr. 4,6 z 5 podľa 23 recenzií).\n` +
    FB_PRAVIDLA('Kontakt a ďalších remeselníkov z obce nájdete na novycabaj.sk 👇', `${r.cinnost.toLowerCase()} Cabaj-Čápor`) +
    `Nepíš, že firmu odporúčame ani že je najlepšia; je to predstavenie miestnej firmy, nie reklama.`,
    'low', 4000);
  ai.remeselnik = upravClanok(out, { tyzden: tyz, datum: dnes, nazov: r.nazov, telefon: r.telefon, odkaz: r.odkaz });
  ai.remeselniciBoli = [...ai.remeselniciBoli, r.nazov];
  log('remeselník týždňa:', r.nazov);
  return { kluc: 'remeselnik:' + tyz, text: ai.remeselnik.facebook, link: 'https://novycabaj.sk/#remeselnici' };
}

// ---------- 4. Výstrahy SHMÚ: zrozumiteľný text ----------
async function vystrahy(d, ai) {
  const nove = d.vystrahy.filter(v => !(v.id in ai.vystrahy));
  if (!nove.length) return;
  const out = await zavolaj(
    z.object({ vystrahy: z.array(z.object({ id: z.string(), text: z.string() })) }),
    `Platné výstrahy SHMÚ pre okres Nitra (JSON, časy v UTC, prepočítaj na slovenský čas):\n${JSON.stringify(nove, null, 1)}\n\n` +
    `Ku každej výstrahe napíš "text": jednu až dve vety po slovensky, čo hrozí, od kedy do kedy (deň a hodina) a jednu praktickú radu ` +
    `(napr. pri poľadovici opatrne na chodníkoch a ceste, pri vetre upevniť veci na záhrade). Vráť všetky id.`,
    'low', 3000);
  for (const v of out.vystrahy) if (nove.some(n => n.id === v.id)) ai.vystrahy[v.id] = v.text.trim();
  log(`výstrahy: ${nove.length} nových`);
}

// ---------- 5. Pozvánky na akcie ----------
async function pozvanky(d, ai) {
  const nove = d.oznamy.filter(o => o.kategoria === 'akcia' && o.datumAkcie && o.datumAkcie >= dnes && !(o.id in ai.pozvanky));
  if (!nove.length) return;
  const out = await zavolaj(
    z.object({ pozvanky: z.array(z.object({ id: z.string(), text: z.string() })) }),
    `Pripravované akcie v obci (JSON):\n${JSON.stringify(nove.map(o => ({ id: o.id, nadpis: o.title, text: o.text, datum: o.datumAkcie, oznam: o.link })), null, 1)}\n\n` +
    `Ku každej akcii napíš "text": krátku pozvánku (2 vety, max. 250 znakov) s dňom v týždni a dátumom. ` +
    `Čas a miesto uveď len vtedy, ak sú v údajoch; inak napíš, že podrobnosti sú v ozname obce. Vráť všetky id.`,
    'low', 3000);
  for (const p of out.pozvanky) if (nove.some(n => n.id === p.id)) ai.pozvanky[p.id] = p.text.trim();
  log(`pozvánky: ${nove.length}`);
}

// ---------- 6. Mesačný súhrn z obecného úradu (1. deň v mesiaci od 9:00) ----------
async function mesacny(d, ai) {
  const minuly = new Date(teraz.getFullYear(), teraz.getMonth() - 1, 1);
  const mes = `${minuly.getFullYear()}-${String(minuly.getMonth() + 1).padStart(2, '0')}`;
  if (!test && (teraz.getDate() !== 1 || teraz.getHours() < 9 || ai.mesacne.some(m => m.mesiac === mes))) return null;
  const vMesiaci = d.oznamy.filter(o => o.date.startsWith(mes));
  if (!vMesiaci.length) return null;
  const out = await zavolaj(CLANOK,
    `Oznamy obce Cabaj-Čápor zverejnené v mesiaci ${mes} (JSON):\n${JSON.stringify(vMesiaci.map(o => ({ nadpis: o.title, text: o.text, zhrnutie: ai.zhrnutia[o.id] || '', kategoria: o.kategoria, zverejnene: o.date })), null, 1)}\n\n` +
    `Napíš mesačný súhrn z obce:\n` +
    `- "nadpis": max. 70 znakov, s názvom mesiaca\n` +
    `- "odseky": 3 až 5 krátkych odsekov. Najprv úradné veci (návrhy nariadení, rozpočet, poplatky a dane, uznesenia): čo sa navrhuje a dokedy sa dá pripomienkovať. Potom doprava, odpad a akcie. ` +
    `Pri návrhoch nariadení jasne napíš, že ide o návrh, a nepíš, či bol schválený, ak to v údajoch nie je.\n` +
    FB_PRAVIDLA('Celý súhrn a oznamy obce nájdete na novycabaj.sk 👇', 'poplatok za odpad Cabaj-Čápor'),
    'medium', 8000);
  const m = upravClanok(out, { mesiac: mes, datum: dnes });
  ai.mesacne = [m, ...ai.mesacne.filter(x => x.mesiac !== mes)].slice(0, 12);
  log('mesačný súhrn:', m.nadpis);
  return { kluc: 'mesacny:' + mes, text: m.facebook, link: 'https://novycabaj.sk/#mesacne' };
}

// ---------- Facebook ----------
const cistFb = v => String(v || '').trim().replace(/^["']|["']$/g, '').replace(/^access_token[\s:="]*/i, '').replace(/[\s",]+$/, '').trim();
async function naFacebook(prispevok, ai) {
  const id = cistFb(process.env.FB_PAGE_ID), token = cistFb(process.env.FB_PAGE_TOKEN);
  if (!prispevok || !id || !token || process.env.FB_POST !== '1' || ai.fbZverejnene.includes(prispevok.kluc)) return;
  if (test) { log('FB: pri teste sa na Facebook nič neposiela'); return; }
  const r = await fetch(`https://graph.facebook.com/v24.0/${id}/feed`, { method: 'POST', body: new URLSearchParams({ message: prispevok.text, link: prispevok.link, access_token: token }) });
  if (!r.ok) { log('FB chyba', r.status, await r.text()); return; }
  ai.fbZverejnene = [...ai.fbZverejnene, prispevok.kluc].slice(-50);
  log('FB zverejnené:', prispevok.kluc);
}

// ---------- beh ----------
if (!process.env.ANTHROPIC_API_KEY) { log('ANTHROPIC_API_KEY nie je nastavený, AI obsah preskakujem.'); process.exit(0); }
const ai = await readJson('ai.json', {});
ai.zhrnutia ??= {}; ai.prehlady ??= []; ai.fbZverejnene ??= []; ai.vystrahy ??= {}; ai.pozvanky ??= {};
ai.mesacne ??= []; ai.remeselniciBoli ??= [];
const d = {
  oznamy: await readJson('oznamy.json', []),
  odpad: await readJson('odpad.json', []),
  pocasie: await readJson('pocasie.json', null),
  inzeraty: await readJson('inzeraty.json', null),
  vystrahy: await readJson('vystrahy.json', []),
  remeselnici: await readJson('remeselnici.json', null),
  meniny: await readJson('meniny.json', null),
};
// každá časť samostatne: chyba jednej nezastaví ostatné
for (const [nazov, fn] of [['zhrnutia', zhrnutia], ['výstrahy', vystrahy], ['pozvánky', pozvanky], ['remeselník', remeselnik], ['prehľad', prehlad], ['mesačný súhrn', mesacny]]) {
  try {
    const prispevok = fn === zhrnutia ? await fn(d.oznamy, ai) : await fn(d, ai);
    await naFacebook(prispevok, ai);
  } catch (e) {
    if (e instanceof Anthropic.AuthenticationError) { log('CHYBA: neplatný ANTHROPIC_API_KEY'); break; }
    else if (e instanceof Anthropic.RateLimitError) log(`CHYBA ${nazov}: limit API, skúsim o hodinu`);
    else if (e instanceof Anthropic.APIError) log(`CHYBA ${nazov}: API ${e.status}: ${e.message}`);
    else log(`CHYBA ${nazov}:`, e.message);
  }
}
// upratať texty k oznamom a výstrahám, ktoré už zmizli
const ids = new Set(d.oznamy.map(o => o.id));
if (ids.size) for (const sk of [ai.zhrnutia, ai.pozvanky]) for (const k of Object.keys(sk)) if (!ids.has(k)) delete sk[k];
const vys = new Set(d.vystrahy.map(v => v.id));
for (const k of Object.keys(ai.vystrahy)) if (!vys.has(k)) delete ai.vystrahy[k];
await writeJson('ai.json', ai);
