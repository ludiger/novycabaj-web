// Skúšobné upozornenie – spúšťa sa ručne v GitHub Actions (Test upozornení).
const { ONESIGNAL_APP_ID: app, ONESIGNAL_API_KEY: key, TEMA: tema = 'vsetci', NADPIS, TEXT } = process.env;
if (!app || !key) { console.error('Chýba ONESIGNAL_APP_ID (premenná) alebo ONESIGNAL_API_KEY (secret) v nastaveniach repozitára.'); process.exit(1); }
const nadpis = NADPIS || 'Skúšobné upozornenie – Nový Cabaj';
const text = TEXT || 'Ak toto vidíte, upozornenia z novycabaj.sk fungujú.';
const ciel = tema === 'vsetci'
  ? { included_segments: ['Total Subscriptions'] }
  : { filters: [{ field: 'tag', key: tema, relation: '=', value: '1' }] };
const r = await fetch('https://api.onesignal.com/notifications?c=push', {
  method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Key ${key}` },
  body: JSON.stringify({ app_id: app, isAnyWeb: true, ...ciel, headings: { en: nadpis, sk: nadpis }, contents: { en: text, sk: text }, url: 'https://novycabaj.sk/#upozornenia' }),
});
const out = await r.json().catch(() => ({}));
console.log(r.status, JSON.stringify(out));
if (!r.ok || out.errors) { console.error('Odoslanie zlyhalo.'); process.exit(1); }
console.log(out.id ? 'Odoslané. Upozornenie by malo prísť do minúty.' : 'Nikto zatiaľ nie je prihlásený na túto tému.');
