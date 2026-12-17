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

| Výstrahy SHMÚ pre okres Nitra (+ push „pocasie“) | Meteoalarm (SHMÚ) | `data/vystrahy.json` |
| Meniny | statický kalendár (sk-meniny, MIT) | `data/meniny.json` |
| AI obsah: zhrnutia oznamov, pozvánky na akcie, vysvetlenie výstrah, remeselník týždňa (po 8:00), týždenný prehľad (pi 17:00), mesačný súhrn (1. deň 9:00) | Claude Opus 5.5 z dát vyššie | `data/ai.json` |

Dôležité oznamy (akcia, upozornenie, doprava) sa po nastavení `FB_POST=1` automaticky
zverejnia aj na Facebook stránke. Pri prvom behu sa staré oznamy len zapamätajú, aby sa stránka nezaplavila.

## Spustenie (jednorazovo)

1. Nahrať tento priečinok do nového GitHub repozitára.
2. Cloudflare → Workers & Pages → Create → Pages → pripojiť repozitár. Build command: prázdne, output: `/`.
3. V Cloudflare Pages → Custom domains pridať `novycabaj.sk` a nastaviť DNS podľa pokynov.
4. GitHub → Settings → Secrets and variables → Actions:
   - secrets `FB_PAGE_ID`, `FB_PAGE_TOKEN` (dlhodobý token stránky, oprávnenia `pages_read_engagement`, `pages_manage_posts`)
   - variable `FB_POST` = `1`, keď chcete automatické príspevky na Facebook
   - secret `ANTHROPIC_API_KEY` (console.anthropic.com → API Keys) pre AI tvorcu obsahu.
     Bez neho web beží ďalej, len bez AI textov. Odhad nákladov: približne 2 $ mesačne.
     Test: Actions → „Aktualizácia dát“ → Run workflow → zaškrtnúť „Vytvoriť týždenný AI prehľad hneď“
     (testovací prehľad sa na Facebook neposiela).
5. GitHub → Actions → „Aktualizácia dát“ → Run workflow (prvé spustenie).

## Lokálny test

```
node scripts/fetch-data.mjs     # stiahne dáta
npx serve .                      # otvorí web na http://localhost:3000
```

## Ďalšie kroky (podľa návrhu)

- adresár remeselníkov: Google Places + Supabase formulár s overením e-mailu
- odstávky vody a elektriny, regionálne správy
