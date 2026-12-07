// novycabaj.sk – statické súbory + malé API pre inzeráty (Susedia susedom).
// Inzeráty sú v Durable Object so SQLite (Cloudflare, bez ďalšieho nastavovania).
import { DurableObject } from 'cloudflare:workers';

const TYPY = ['darujem', 'vymenim', 'hladam', 'pozicam', 'pomoc', 'strata', 'zbierka'];
const dnes = () => new Date().toISOString().slice(0, 10);
const plus = (d, n) => new Date(Date.parse(d) + n * 864e5).toISOString().slice(0, 10);
const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });
const text = (v, max) => String(v ?? '').replace(/[\u0000-\u0008\u000b-\u001f]/g, '').trim().slice(0, max);
const sha256 = async s => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)))].map(b => b.toString(16).padStart(2, '0')).join('');

export class Nastenka extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.sql.exec(`CREATE TABLE IF NOT EXISTS inzeraty (
      id TEXT PRIMARY KEY, typ TEXT NOT NULL, nazov TEXT NOT NULL, popis TEXT, kontakt TEXT NOT NULL,
      vytvorene TEXT NOT NULL, platiDo TEXT NOT NULL, token TEXT NOT NULL, skryte INTEGER NOT NULL DEFAULT 0, ip TEXT)`);
  }
  zoznam() {
    return this.sql.exec(`SELECT id, typ, nazov, popis, kontakt, vytvorene, platiDo FROM inzeraty
      WHERE skryte = 0 AND platiDo >= ? ORDER BY vytvorene DESC LIMIT 300`, dnes()).toArray();
  }
  pridaj(a, ip) {
    const hodina = new Date(Date.now() - 3600e3).toISOString();
    const n = this.sql.exec('SELECT COUNT(*) AS n FROM inzeraty WHERE ip = ? AND vytvorene > ?', ip, hodina).one().n;
    if (n >= 5) return { chyba: 'Príliš veľa inzerátov naraz. Skúste to o hodinu.' };
    const aktivne = this.sql.exec('SELECT COUNT(*) AS n FROM inzeraty WHERE skryte = 0 AND platiDo >= ?', dnes()).one().n;
    if (aktivne >= 500) return { chyba: 'Nástenka je plná, skúste to neskôr.' };
    const id = crypto.randomUUID().slice(0, 8), token = crypto.randomUUID();
    const vytvorene = new Date().toISOString();
    this.sql.exec('INSERT INTO inzeraty (id, typ, nazov, popis, kontakt, vytvorene, platiDo, token, ip) VALUES (?,?,?,?,?,?,?,?,?)',
      id, a.typ, a.nazov, a.popis, a.kontakt, vytvorene, plus(dnes(), 30), token, ip);
    return { id, token };
  }
  zmaz(id, token, admin) {
    const r = this.sql.exec('SELECT token FROM inzeraty WHERE id = ?', id).toArray()[0];
    if (!r) return false;
    if (!admin && r.token !== token) return false;
    this.sql.exec('UPDATE inzeraty SET skryte = 1 WHERE id = ?', id);
    return true;
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (!url.pathname.startsWith('/api/')) return env.ASSETS.fetch(request);
    const db = env.NASTENKA.get(env.NASTENKA.idFromName('novy-cabaj'));
    const admin = async () => { const k = request.headers.get('x-admin-key'); return !!k && !!env.ADMIN_KEY_HASH && (await sha256(k)) === env.ADMIN_KEY_HASH; };

    if (url.pathname === '/api/inzeraty' && request.method === 'GET') return json({ inzeraty: await db.zoznam() });

    if (url.pathname === '/api/inzeraty' && request.method === 'POST') {
      let b; try { b = await request.json(); } catch { return json({ chyba: 'Neplatné údaje.' }, 400); }
      if (b.web) return json({ id: 'ok', token: '' }); // pasca na roboty
      const a = { typ: text(b.typ, 20), nazov: text(b.nazov, 80), popis: text(b.popis, 500), kontakt: text(b.kontakt, 80) };
      if (!TYPY.includes(a.typ)) return json({ chyba: 'Vyberte typ inzerátu.' }, 400);
      if (a.nazov.length < 3) return json({ chyba: 'Doplňte názov.' }, 400);
      if (a.kontakt.length < 5) return json({ chyba: 'Doplňte kontakt.' }, 400);
      if (/https?:\/\/|www\./i.test(a.nazov + ' ' + a.popis)) return json({ chyba: 'Odkazy na weby v inzeráte nie sú povolené.' }, 400);
      const r = await db.pridaj(a, request.headers.get('cf-connecting-ip') || '');
      return json(r, r.chyba ? 429 : 201);
    }

    const m = url.pathname.match(/^\/api\/inzeraty\/([\w-]{4,40})$/);
    if (m && request.method === 'DELETE') {
      const ok = await db.zmaz(m[1], request.headers.get('x-token') || '', await admin());
      return json({ ok }, ok ? 200 : 403);
    }
    if (url.pathname === '/api/admin' && request.method === 'GET') return json({ admin: await admin() });
    return json({ chyba: 'Nenájdené.' }, 404);
  },
};
