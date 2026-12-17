// Automatický zberač dát pre novycabaj.sk
// Spúšťa sa každú hodinu cez GitHub Actions (.github/workflows/update.yml).
// Bez závislostí, stačí Node 20+.
//
// Voliteľné premenné prostredia (GitHub → Settings → Secrets):
//   FB_PAGE_ID, FB_PAGE_TOKEN  – čítanie príspevkov FB stránky a zverejňovanie dôležitých akcií
//   FB_POST=1                  – zapne automatické príspevky na FB stránku
//   LOCAL_RSS_DIR              – len na testovanie: číta RSS zo súborov namiesto internetu

import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const DATA = path.join(ROOT, 'data');
const OBEC = 'https://www.cabajcapor.sk';
const FEEDS = { oznamy: 1, odpad: 17, kultura: 3 };
const LAT = 48.275, LON = 18.054; // Nový Cabaj (Ružová ulica)
const UA = 'novycabaj.sk-bot/1.0 (+https://novycabaj.sk)';

// ---------- pomocné ----------
const log = (...a) => console.log('[zberač]', ...a);
const decode = s => (s || '')
  .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
  .replace(/<[^>]+>/g, ' ')
  .replace(/&nbsp;/g, ' ').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'")
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>')
  .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(+n))
  .replace(/&amp;/g, '&')
  .replace(/\s+/g, ' ').trim();
const tag = (xml, name) => { const m = xml.match(new RegExp(`<${name}[^>]*>([\\s\\S]*?)</${name}>`)); return m ? decode(m[1]) : ''; };

async function getText(url) {
  const r = await fetch(url, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(20000) });
  if (!r.ok) throw new Error(`${url} → HTTP ${r.status}`);
  return r.text();
}
async function getFeed(id) {
  if (process.env.LOCAL_RSS_DIR) return readFile(path.join(process.env.LOCAL_RSS_DIR, `${id}.xml`), 'utf8');
  // 1. priamo z webu obce (z GitHubu ho blokuje overenie hCaptcha)
  try {
    const xml = await getText(`${OBEC}/get_rss.php?id=${id}`);
    if (/<item[\s>]/.test(xml)) return xml;
    log(`RSS ${id}: web obce nevrátil položky (${xml.length} B), skúšam kópiu zo zberača na Macu`);
  } catch (e) { log(`RSS ${id}: ${e.message}, skúšam kópiu zo zberača na Macu`); }
  // 2. kópia, ktorú nahráva zberač na Lubovom Macu (scripts/mac/zberac.sh) do data/raw/
  const raw = await readFile(path.join(DATA, 'raw', `rss-${id}.xml`), 'utf8').catch(() => '');
  if (!/<item[\s>]/.test(raw)) throw new Error(`RSS ${id}: nedostupné a kópia zo zberača chýba`);
  return raw;
}
function parseRss(xml) {
  return [...xml.matchAll(/<item[\s>][\s\S]*?<\/item>/g)].map(([it]) => ({
    title: tag(it, 'title'),
    link: tag(it, 'link'),
    text: tag(it, 'description').replace(/^\.\.\.$/, ''),
    date: tag(it, 'dc:date') || tag(it, 'pubDate'),
  }));
}
async function readJson(name, fallback) {
  try { return JSON.parse(await readFile(path.join(DATA, name), 'utf8')); } catch { return fallback; }
}
async function writeJson(name, data) {
  await writeFile(path.join(DATA, name), JSON.stringify(data, null, 1) + '\n');
}

// ---------- pravidlá: čo sa týka Nového Cabaja ----------
// Nový Cabaj a jeho ulice (podľa mapy od Luba): Nový Cabaj, Muškátová, Púpavová, Ružová, Tulipánová, Narcisová, Orgovánová.
// Ulice sa hľadajú s veľkým písmenom (v oznamoch ide o názov ulice) a vo všetkých pádoch.
const NOVY_RE = [/nov(ý|ého|om|ému|ým)\s+cabaj/i, /(?<!\p{L})(Muškátov|Púpavov|Ružov|Tulipánov|Narcisov|Orgovánov)(á|ej|ú|ou|ých)(?!\p{L})/u];
const NOVY = { test: t => NOVY_RE.some(re => re.test(t)) };
// "Čápor" samostatne (nie v názve obce Cabaj-Čápor) = týka sa len časti Čápor
const lenCapor = t => { const r = t.replace(/cabaj\s*-\s*čápor\w*/gi, ''); return /čápor/i.test(r) && !/cabaj/i.test(r); };

const KATEGORIE = [
  ['urad', /nariaden|rozpočet|uznesen/i],
  ['akcia', /mikuláš|podujat|koncert|festival|deň obce|dni obce|jarmok|zábav|turnaj|beh |súťaž|divadl|výstav|karneval|stavanie mája|hody|zbierk|slávnos|pozvánk|pozývame|knižnic/i],
  ['odpad', /odpad|vývoz|zber|kontajner|separ/i],
  ['doprava', /cestovn|autobus|linka|doprav|uzávierk|uzavret/i],
  ['upozornenie', /výzva|upozorn|odstávk|prerušen|distribučná|vodárensk|krízov|deratizác|spaľovan|kúriť|ovzduš/i],
  ['urad', /nariaden|vzn|rozpočet|uznesen|zásielk|konani|rozhodnut|voľb|volebn|kontrol|zverejnen|oznámenie o/i],
];
const kategoria = t => (KATEGORIE.find(([, re]) => re.test(t)) || ['ine'])[0];
const DOLEZITE = new Set(['akcia', 'upozornenie', 'doprava']);

const MES = { januára: 1, februára: 2, marca: 3, apríla: 4, mája: 5, júna: 6, júla: 7, augusta: 8, septembra: 9, októbra: 10, novembra: 11, decembra: 12 };
function datumAkcie(t, rokZverejnenia) {
  let m = t.match(/(\d{1,2})\.\s*(januára|februára|marca|apríla|mája|júna|júla|augusta|septembra|októbra|novembra|decembra)(?:\s+(\d{4}))?/i);
  if (m) return iso(+m[3] || rokZverejnenia, MES[m[2].toLowerCase()], +m[1]);
  m = t.match(/(\d{1,2})\.\s*(\d{1,2})\.\s*(\d{4})/);
  if (m) return iso(+m[3], +m[2], +m[1]);
  return null;
}
const iso = (y, mo, d) => `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;

// ---------- 1. Oznamy obce ----------
async function oznamy() {
  const items = parseRss(await getFeed(FEEDS.oznamy));
  const out = items
    .filter(i => !lenCapor(`${i.title} ${i.text}`))
    .map(i => {
      const full = `${i.title} ${i.text}`;
      const kat = kategoria(full);
      return {
        id: i.link.split('/').pop().replace('.html', ''),
        title: i.title,
        text: i.text.slice(0, 280),
        link: i.link.startsWith('http') ? i.link : OBEC + i.link,
        date: i.date.slice(0, 10),
        kategoria: kat,
        dolezite: DOLEZITE.has(kat),
        novyCabaj: NOVY.test(full),
        datumAkcie: kat === 'akcia' ? datumAkcie(full, +i.date.slice(0, 4)) : null,
      };
    })
    .sort((a, b) => (b.novyCabaj - a.novyCabaj) || b.date.localeCompare(a.date));
  log(`oznamy: ${out.length} (z ${items.length})`);
  return out;
}

// ---------- 2. Vývoz odpadu (časť Cabaj) ----------
async function odpad() {
  const items = parseRss(await getFeed(FEEDS.odpad));
  const out = [];
  for (const i of items) {
    const m = i.title.match(/^(\d{1,2})\.(\d{1,2})\.(\d{4})\s*-\s*(.+)$/);
    if (!m) continue;
    const zvysok = m[4].trim();
    if (/čápor|osady/i.test(zvysok)) continue; // Nový Cabaj patrí pod časť Cabaj
    const druh = zvysok.replace(/\s*Cabaj\s*$/i, '').trim();
    out.push({ date: iso(+m[3], +m[2], +m[1]), druh, link: i.link });
  }
  const uniq = [...new Map(out.map(o => [o.date + o.druh, o])).values()].sort((a, b) => a.date.localeCompare(b.date));
  log(`odpad: ${uniq.length}`);
  return uniq;
}

// ---------- 3. Počasie (Open-Meteo, bez kľúča) ----------
async function pocasie() {
  const q = new URLSearchParams({
    latitude: LAT, longitude: LON, timezone: 'Europe/Bratislava', forecast_days: 7,
    current: 'temperature_2m,weather_code,wind_speed_10m',
    daily: 'weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max',
  });
  const j = JSON.parse(await getText(`https://api.open-meteo.com/v1/forecast?${q}`));
  return {
    teraz: { cas: j.current.time, teplota: j.current.temperature_2m, kod: j.current.weather_code, vietor: j.current.wind_speed_10m },
    dni: j.daily.time.map((d, k) => ({ d, kod: j.daily.weather_code[k], max: j.daily.temperature_2m_max[k], min: j.daily.temperature_2m_min[k], zrazky: j.daily.precipitation_probability_max[k] })),
  };
}

// ---------- 3b. Výstrahy pred počasím (SHMÚ cez Meteoalarm, okres Nitra) ----------
const VYSTRAHY_OKRES = 'Nitra';
const VYS_TYP = [[/ic(e|ing)|glaze|freezing/i, 'poľadovica'], [/snow/i, 'sneh'], [/wind/i, 'silný vietor'], [/fog/i, 'hmla'], [/thunder/i, 'búrky'], [/rain|flood/i, 'dážď'], [/high.?temp|heat/i, 'horúčavy'], [/low.?temp|frost|cold/i, 'mráz'], [/fire/i, 'požiare']];
const VYS_STUPEN = { moderate: '1. stupeň (žltá)', severe: '2. stupeň (oranžová)', extreme: '3. stupeň (červená)' };
async function vystrahy() {
  const xml = await getText('https://feeds.meteoalarm.org/feeds/meteoalarm-legacy-atom-slovakia');
  const teraz = new Date();
  const out = [...xml.matchAll(/<entry>([\s\S]*?)<\/entry>/g)].map(m => m[1])
    .map(e => ({
      id: tag(e, 'cap:identifier') || tag(e, 'id'),
      okres: tag(e, 'cap:areaDesc'),
      udalost: tag(e, 'cap:event'),
      zavaznost: tag(e, 'cap:severity'),
      od: tag(e, 'cap:onset') || tag(e, 'cap:effective'),
      do: tag(e, 'cap:expires'),
    }))
    .map(v => ({ ...v, typ: (VYS_TYP.find(([re]) => re.test(v.udalost)) || [, 'nebezpečné počasie'])[1], stupen: VYS_STUPEN[v.zavaznost.toLowerCase()] || v.zavaznost }))
    .filter(v => v.okres === VYSTRAHY_OKRES && v.do && new Date(v.do) > teraz && /moderate|severe|extreme/i.test(v.zavaznost))
    .filter((v, i, all) => all.findIndex(w => w.udalost === v.udalost && w.od === v.od && w.do === v.do) === i)
    .sort((a, b) => a.od.localeCompare(b.od));
  log(`výstrahy: ${out.length} pre okres ${VYSTRAHY_OKRES}`);
  return out;
}

// ---------- 4. Facebook stránka ----------
const FB = 'https://graph.facebook.com/v24.0';
const cistFb = v => String(v || '').trim().replace(/^["']|["']$/g, '').replace(/^access_token[\s:="]*/i, '').replace(/[\s",]+$/, '').trim();
async function facebookCitaj() {
  const { FB_PAGE_ID: id0, FB_PAGE_TOKEN: token0 } = process.env; const id = cistFb(id0), token = cistFb(token0);
  if (!id || !token) return null;
  const j = JSON.parse(await getText(`${FB}/${id}/posts?fields=message,created_time,permalink_url,full_picture&limit=6&access_token=${token}`));
  return (j.data || []).filter(p => p.message).map(p => ({ text: p.message.slice(0, 300), date: p.created_time.slice(0, 10), link: p.permalink_url }));
}
async function facebookZverejni(oznamyList) {
  const { FB_PAGE_ID: id0, FB_PAGE_TOKEN: token0, FB_POST } = process.env; const id = cistFb(id0), token = cistFb(token0);
  if (!id || !token || FB_POST !== '1') return;
  const stav = await readJson('fb-stav.json', { zverejnene: [] });
  const prvyBeh = stav.zverejnene.length === 0;
  const nove = oznamyList.filter(o => o.dolezite && !stav.zverejnene.includes(o.id));
  for (const o of nove) {
    // pri prvom spustení len zapamätať, nezaplaviť stránku starými oznamami
    if (!prvyBeh) {
      const kedy = o.datumAkcie ? `\n📅 ${o.datumAkcie.split('-').reverse().join('.')}` : '';
      const message = `${o.title}${kedy}\n\n${o.text}\n\nViac: ${o.link}\nVšetky oznamy: https://novycabaj.sk`;
      const r = await fetch(`${FB}/${id}/feed`, { method: 'POST', body: new URLSearchParams({ message, link: o.link, access_token: token }) });
      if (!r.ok) { log('FB chyba', r.status, await r.text()); continue; }
      log('FB zverejnené:', o.title);
    }
    stav.zverejnene.push(o.id);
  }
  stav.zverejnene = stav.zverejnene.slice(-500);
  await writeJson('fb-stav.json', stav);
}


// ---------- 5. Upozornenia do mobilu (OneSignal) ----------
async function posliPush(tema, nadpis, text, url) {
  const { ONESIGNAL_APP_ID: app, ONESIGNAL_API_KEY: key } = process.env;
  if (!app || !key) return false;
  const r = await fetch('https://api.onesignal.com/notifications?c=push', {
    method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Key ${key}` },
    body: JSON.stringify({ app_id: app, isAnyWeb: true, filters: [{ field: 'tag', key: tema, relation: '=', value: '1' }],
      headings: { en: nadpis, sk: nadpis }, contents: { en: text || nadpis, sk: text || nadpis }, url: url || 'https://novycabaj.sk' }),
  });
  if (!r.ok) { log('push chyba', r.status, await r.text()); return false; }
  log('push:', tema, nadpis); return true;
}
async function upozornenia(oznamyList, odpadList) {
  if (!process.env.ONESIGNAL_APP_ID || !process.env.ONESIGNAL_API_KEY) return;
  const stav = await readJson('push-stav.json', { odoslane: [] });
  const prvyBeh = stav.odoslane.length === 0;
  const novy = id => !stav.odoslane.includes(id);
  const hotovo = id => stav.odoslane.push(id);
  // nové oznamy obce
  for (const o of oznamyList || []) {
    const id = 'oz:' + o.id; if (!novy(id)) continue;
    if (!prvyBeh && (o.kategoria === 'akcia' || o.dolezite || o.novyCabaj)) {
      const tema = o.kategoria === 'akcia' ? 'akcie' : 'oznamy';
      const kedy = o.datumAkcie ? ` (${o.datumAkcie.split('-').reverse().join('.')})` : '';
      await posliPush(tema, o.title + kedy, o.text || 'Nový oznam obce', 'https://novycabaj.sk/#' + (tema === 'akcie' ? 'akcie' : 'oznamy'));
    }
    hotovo(id);
  }
  // nové inzeráty a zbierky
  const inz = (await readJson('inzeraty.json', { inzeraty: [] })).inzeraty || [];
  for (const a of inz) {
    const id = 'inz:' + (a.id || a.nazov); if (!novy(id)) continue;
    if (!prvyBeh && (a.typ === 'zbierka' || a.typ === 'darujem'))
      await posliPush(a.typ === 'zbierka' ? 'zbierky' : 'darujem', (a.typ === 'zbierka' ? 'Zbierka: ' : 'Darujem: ') + a.nazov, a.popis || '', 'https://novycabaj.sk/#susedia');
    hotovo(id);
  }
  // nové výstrahy pred počasím (SHMÚ)
  for (const v of await readJson('vystrahy.json', [])) {
    const id = 'vys:' + v.id; if (!novy(id)) continue;
    if (!prvyBeh) await posliPush('pocasie', 'Výstraha SHMÚ pre okres Nitra', `${v.typ[0].toUpperCase() + v.typ.slice(1)}, ${v.stupen}`, 'https://novycabaj.sk/#vystrahy');
    hotovo(id);
  }
  // pripomienka vývozu odpadu večer pred dňom vývozu (18:00 – 19:59 miestneho času)
  const teraz = new Date(new Date().toLocaleString('en-US', { timeZone: 'Europe/Bratislava' }));
  if (teraz.getHours() >= 18 && teraz.getHours() < 20) {
    const zajtra = new Date(teraz); zajtra.setDate(zajtra.getDate() + 1);
    const z = `${zajtra.getFullYear()}-${String(zajtra.getMonth() + 1).padStart(2, '0')}-${String(zajtra.getDate()).padStart(2, '0')}`;
    const druhy = (odpadList || []).filter(w => w.date === z).map(w => w.druh);
    const id = 'odpad:' + z;
    if (druhy.length && novy(id)) { await posliPush('odpad', `Zajtra sa vyváža: ${druhy.join(' + ')}`, 'Nádobu vyložte dnes večer.', 'https://novycabaj.sk/#odpad'); hotovo(id); }
  }
  stav.odoslane = stav.odoslane.slice(-1000);
  await writeJson('push-stav.json', stav);
}

// ---------- beh ----------
async function krok(nazov, fn, subor) {
  try {
    const data = await fn();
    if (data !== null && data !== undefined) await writeJson(subor, data);
    return { nazov, ok: true, data };
  } catch (e) {
    log(`CHYBA ${nazov}: ${e.message} (ponechávam posledné dáta)`);
    return { nazov, ok: false, chyba: e.message };
  }
}

if (!existsSync(DATA)) await mkdir(DATA, { recursive: true });
const vysledky = [
  await krok('oznamy', oznamy, 'oznamy.json'),
  await krok('odpad', odpad, 'odpad.json'),
  await krok('pocasie', pocasie, 'pocasie.json'),
  await krok('facebook', facebookCitaj, 'facebook.json'),
  await krok('vystrahy', vystrahy, 'vystrahy.json'),
  await krok('inzeraty', async () => { const j = JSON.parse(await getText('https://novycabaj.sk/api/inzeraty')); if (!Array.isArray(j.inzeraty)) throw new Error('neplatná odpoveď'); return { inzeraty: j.inzeraty }; }, 'inzeraty.json'),
];
const oz = vysledky[0];
if (oz.ok) await facebookZverejni(oz.data).catch(e => log('FB:', e.message));
await upozornenia(oz.ok ? oz.data : null, vysledky[1].ok ? vysledky[1].data : null).catch(e => log('push:', e.message));

await writeJson('stav.json', {
  aktualizovane: new Date().toISOString(),
  zdroje: Object.fromEntries(vysledky.map(v => [v.nazov, !v.ok ? `chyba: ${v.chyba}` : v.data === null ? 'nenastavené' : 'ok'])),
});
if (vysledky.some(v => !v.ok && v.nazov !== 'facebook')) process.exitCode = 0; // web beží ďalej so staršími dátami
