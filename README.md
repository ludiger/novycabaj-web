# novycabaj.sk – prvá verzia

Susedský web pre Nový Cabaj. Statická stránka (`index.html`) číta dáta z priečinka `data/`,
ktoré každú hodinu obnovuje skript `scripts/fetch-data.mjs` cez GitHub Actions.

## Čo sa aktualizuje samo

| Dáta | Zdroj | Súbor |
| --- | --- | --- |
| Oznamy obce (bez oznamov len pre Čápor) | RSS cabajcapor.sk, kanál Oznamy | `data/oznamy.json` |
| Vývoz odpadu pre časť Cabaj | RSS cabajcapor.sk, kanál Vývoz odpadu | `data/odpad.json` |
| Akcie (napr. Mikuláš) | rozpoznané z oznamov | `data/oznamy.json` (kategória `akcia`) |
| Počasie na 7 dní | Open-Meteo | `data/pocasie.json` |
| Príspevky FB stránky | Facebook Graph API (po nastavení tokenu) | `data/facebook.json` |

Dôležité oznamy (akcia, upozornenie, doprava) sa po nastavení `FB_POST=1` automaticky
zverejnia aj na Facebook stránke. Pri prvom behu sa staré oznamy len zapamätajú, aby sa stránka nezaplavila.

## Spustenie (jednorazovo)

1. Nahrať tento priečinok do nového GitHub repozitára.
2. Cloudflare → Workers & Pages → Create → Pages → pripojiť repozitár. Build command: prázdne, output: `/`.
3. V Cloudflare Pages → Custom domains pridať `novycabaj.sk` a nastaviť DNS podľa pokynov.
4. GitHub → Settings → Secrets and variables → Actions:
   - secrets `FB_PAGE_ID`, `FB_PAGE_TOKEN` (dlhodobý token stránky, oprávnenia `pages_read_engagement`, `pages_manage_posts`)
   - variable `FB_POST` = `1`, keď chcete automatické príspevky na Facebook
5. GitHub → Actions → „Aktualizácia dát“ → Run workflow (prvé spustenie).

## Lokálny test

```
node scripts/fetch-data.mjs     # stiahne dáta
npx serve .                      # otvorí web na http://localhost:3000
```

## Ďalšie kroky (podľa návrhu)

- adresár remeselníkov: Google Places + Supabase formulár s overením e-mailu
- AI filtrovanie a zhrnutia (Claude Haiku) namiesto pravidiel podľa kľúčových slov
- odstávky vody a elektriny, regionálne správy
