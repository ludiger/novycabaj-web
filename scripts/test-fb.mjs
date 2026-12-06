// Test prepojenia s Facebook stránkou – spúšťa sa ručne v GitHub Actions (Test Facebooku).
const FB = 'https://graph.facebook.com/v24.0';
const cist = v => String(v || '').trim().replace(/^["']|["']$/g, '').replace(/^access_token[\s:=\"]*/i, '').replace(/[\s",]+$/, '').trim();
const id = cist(process.env.FB_PAGE_ID), token = cist(process.env.FB_PAGE_TOKEN);
const { REZIM = 'overit', TEXT } = process.env;
if (!id || !token) { console.error('Chýba secret FB_PAGE_ID alebo FB_PAGE_TOKEN v nastaveniach repozitára.'); process.exit(1); }
console.log(`Kontrola: FB_PAGE_ID má ${id.length} znakov (${/^\d+$/.test(id) ? 'len číslice – OK' : 'POZOR: nie sú to len číslice'}), FB_PAGE_TOKEN má ${token.length} znakov, ${token.startsWith('EAA') ? 'začína správne (EAA…)' : 'POZOR: nezačína na EAA – asi je vložená iná hodnota'}${/\s/.test(token) ? ', POZOR: obsahuje medzeru alebo nový riadok' : ''}.`);
const get = async (path) => { const r = await fetch(`${FB}/${path}${path.includes('?') ? '&' : '?'}access_token=${encodeURIComponent(token)}`); return [r.ok, await r.json()]; };

const [okMe, me] = await get('me?fields=id,name');
if (!okMe) { console.error('Token nefunguje:', me.error?.message); process.exit(1); }
const [okAcc, acc] = await get('me/accounts?fields=id,name');
const jeUser = okAcc && Array.isArray(acc.data);
console.log(`Token patrí: ${me.name} (ID ${me.id}) – ${jeUser ? 'je to POUŽÍVATEĽSKÝ token, nie token stránky' : 'je to token stránky'}.`);
if (jeUser) { console.log('Stránky, ktoré tento používateľ spravuje:'); for (const a of acc.data) console.log(` - ${a.name}: ID ${a.id}`); }
else if (me.id !== id) console.log(`POZOR: FB_PAGE_ID nesedí. Token je pre stránku s ID ${me.id} – toto číslo vložte do FB_PAGE_ID.`);
const [ok, page] = await get(`${id}?fields=name,id`);
if (!ok) { console.error('Token alebo ID stránky nesedí:', page.error?.message); process.exit(1); }
console.log(`Stránka: ${page.name} (${page.id})`);

const [ok2, dbg] = await get(`debug_token?input_token=${encodeURIComponent(token)}`);
if (ok2 && dbg.data) {
  const d = dbg.data; const exp = d.expires_at ? new Date(d.expires_at * 1000).toISOString().slice(0, 10) : 'nikdy';
  console.log(`Token: typ ${d.type}, platnosť do: ${exp}, oprávnenia: ${(d.scopes || []).join(', ')}`);
  if (!(d.scopes || []).includes('pages_manage_posts')) console.log('POZOR: chýba oprávnenie pages_manage_posts – zverejňovanie nepôjde.');
}

const [ok3, posts] = await get(`${id}/posts?fields=message,created_time&limit=3`);
if (ok3) { console.log('Posledné príspevky:'); for (const p of posts.data || []) console.log(' -', p.created_time.slice(0, 10), (p.message || '').slice(0, 80).replace(/\n/g, ' ')); }
else console.log('Čítanie príspevkov zlyhalo:', posts.error?.message);

if (REZIM === 'zverejnit') {
  const message = TEXT || 'Skúšobný príspevok z webu novycabaj.sk. Prepojenie s Facebookom funguje. 💚';
  const r = await fetch(`${FB}/${id}/feed`, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ message, link: 'https://novycabaj.sk', access_token: token }) });
  const out = await r.json();
  if (!r.ok) { console.error('Zverejnenie zlyhalo:', out.error?.message); process.exit(1); }
  console.log('Zverejnené, ID príspevku:', out.id);
} else console.log('Overenie OK. Pre skúšobný príspevok spustite znova s režimom "zverejnit".');
