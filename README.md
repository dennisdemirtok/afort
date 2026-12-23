# AFORT – Faktura-automat

Hämtar leverantörsfakturor från Gmail, tolkar PDF:erna, håller koll på vad som är betalt och skapar
betalfiler (ISO 20022 pain.001) för Nordea.

## Så fungerar det

- **Gmail** kontrolleras var 15:e minut (och vid start). Mail från avsändarna under *Inställningar →
  Avsändare som hämtas in* med en bifogad PDF blir fakturor. Hämtningen bygger inte på att mailet är
  oläst – de senaste 30 dagarna gås igenom och redan kända mail hoppas över.
- **Fakturanummer** tas i första hand från ämnesraden (`src/services/invoice-extract.ts`), övrigt från
  PDF:en (`src/services/pdf-parser.ts`).
- **Påminnelser och vidarebefordrade kopior** av en faktura som redan finns blir inte nya fakturor;
  de ger i stället en notis: röd om fakturan är obetald hos oss, gul varning om den är markerad
  betald men leverantören ändå påminner (betalningen kan ha gått till fel konto). Ett betalningskrav
  utan fakturanummer i ämnesraden ("Wezwanie do zapłaty") ger en notis som pekar till mailet.
- **Bankkonto** läses ur PDF:en (IBAN, även polska kontonummer) och kontrollsiffran verifieras. Får en
  leverantör ett annat konto än på sin förra faktura visas en gul varning innan man betalar.
- **Raderade fakturor** kommer aldrig tillbaka, inte heller vid *Läs om alla fakturor*.
- **Läs om alla fakturor** (Inställningar → Underhåll) tolkar om alla mail i bakgrunden men rör inte
  status, betalmarkeringar eller fakturor som ändrats för hand.
- **Pro forma** från Feelgood hämtas inte (slutfakturan FD … kommer efter leverans). Numret sparas så att
  en bankbetalning som anger pro forma-numret ändå matchas mot slutfakturan.
- **Kreditnotor**: en PDF med rubriken "CREDIT NOTE"/"Kreditfaktura" eller ämnesraden "Creditnote 123" får negativt
  belopp, ingen förfallodag och kan inte betalas. Från en känd avsändare plockas de upp även som svar i en tråd.
  Fakturan de gäller läses ur mailet ("on invoice 16620131") och kan fyllas i på kreditnotan. Betalfilen betalar
  fakturan minus kreditnotan, med båda numren i meddelandet, och kreditnotan bockas av när fakturan betalas.
- **Ladda upp faktura** (fliken *Fakturor*): en faktura som inte kom med mail läses från PDF:en på samma sätt. Leverantören
  känns igen om namnet står i PDF:en, och fakturan kan läggas in som redan betald med ett betaldatum.
- **Kvitton** (fliken *Kvitton*): kortköp från Distribold, Google, Meta och PostNord hämtas från samma Gmail. En avsändare
  kan få ett startdatum – då hämtas bara kvitton från och med det (PostNord betalades privat före 11 november 2026).
  Finns en PDF sparas den, annars sparas själva mailet. Belopp och referens tolkas så gott det går och
  kan rättas för hand; bokföraren markerar kvittot som bokfört. Avsändare styrs under *Inställningar →
  Kvitton som hämtas in*.
- **Google Ads** mailar bara "Ditt faktureringsdokument är klart" med fakturanumret och en länk – aldrig PDF:en
  (kortbetalning ger varken PDF i mailet eller API-åtkomst). De mailen blir inga kvitton; fakturan kommer in
  som PDF via Chrome-tillägget nedan.
- **Ladda upp kvitton** (fliken *Kvitton*): PDF:er som inte kommer med mail, t.ex. Meta-kvitton nedladdade under
  Fakturering och betalningar → Betalningsaktivitet, blir kvitton med datum, belopp och fakturanummer ur PDF:en.
  Samma fakturanummer laddas inte in två gånger. Ett enskilt kvitto kan också få en PDF i stället för mailet.
- **Chrome-tillägget** (`chrome-extension/`) hämtar fakturor som bara finns bakom inloggning, med den inloggning
  som redan finns i Chrome, och skickar de som AFORT saknar till `POST /api/receipt-documents`:
  - *Google Ads* – Fakturering → Dokument, dag 1–15 varje månad tills förra månadens faktura är hämtad.
  - *Anthropic* – Claude Console → Billing (samma API som sidan använder, PDF via Stripe), en gång om dagen,
    fakturor från och med ett valt datum.
  En ny portal = en post i `PORTALS` i `background.js`, ett content script för portalens sidor och dess
  behörigheter i `manifest.json`. Installera: `chrome://extensions` → Utvecklarläge → *Läs in okomprimerat
  tillägg* → välj mappen `chrome-extension` (efter ändringar: klicka på ladda om-pilen). Klicka på tilläggets
  ikon och fyll i AFORT-adressen och `AUTH_TOKEN`.
- **Shopify** (fliken *Shopify*): utbetalningar från Shopify Payments hämtas via Admin API. Appen *AFORT*
  i Shopifys Dev Dashboard (organisation Transfercraft) är installerad i butiken med
  `read_shopify_payments_payouts` + `read_shopify_payments_accounts`. Sätt `SHOPIFY_STORE_DOMAIN`
  (`viwrsi-jk.myshopify.com`), `SHOPIFY_CLIENT_ID` och `SHOPIFY_CLIENT_SECRET`; AFORT hämtar en ny
  24-timmarstoken med client credentials när den behövs. All försäljning har 25 % moms (`SHOPIFY_VAT_RATE`),
  så momsen räknas fram ur bruttot och visas i fliken och i underlaget. Shopifys avgifter är utan moms. Varje utbetalning får en CSV med alla ordrar,
  återbetalningar och avgifter plus en sammanställning. Hämtas varje morgon och på knapptryck.
- **Verifikationsförslag** (på varje kvitto): konton, debet och kredit att kopiera till Fortnox. Förslaget utgår från
  källan (`src/services/voucher.ts`: Meta/Google Ads → 5910, Google Workspace/Anthropic → 6540, Distribold → 4515)
  och vad kvittot säger om moms – omvänd skattskyldighet (4535/4598 + 2645/2614), utländsk säljare som debiterat
  svensk moms (hela beloppet som kostnad) eller svensk moms 25 % (2641). Beloppet är det som drogs i SEK från
  banken. Klicka på ett konto eller belopp för att kopiera det. Kontona ska stämmas av med bokföraren.
- **Kassaflöde** (fliken *Kassaflöde*, `src/services/cashflow.ts`): saldot från senast uppladdade kontoutdrag, en prognos 16 veckor
  framåt och preliminär moms per kvartal. Varje uppladdat kontoutdrag sparas (samma rad lagras bara en gång, så filerna får överlappa).
  Linjen *Kända poster* är bara det som är känt: obetalda fakturor på förfallodagen, väntande Shopify-pengar till nästa utbetalning, obetalda
  kundfakturor från Fortnox och momsen. Linjen *Prognos* lägger till det som brukar komma: Shopify med snittet av de fyra senaste
  veckornas utbetalningar, kundfakturor med snittet av de 13 senaste veckorna när de skickade fakturorna tar slut (30 dagar fram),
  leverantörer och kort med snittet av de fyra senaste veckorna på kontoutdraget (eller de kända fakturorna om de är fler), och
  momsen på den beräknade försäljningen. Betalningar som redan syns på kontoutdraget räknas inte två gånger.
  Tryckeriet (Fancywork) fakturerar det som tryckts ("…/DRUK"), sedan december 2026 per omgång beställningar med 7–14
  dagars betalning. Det som sålts sedan senaste fakturan är inte fakturerat än: kostnaden räknas som den försäljningen utan
  moms gånger tryckeriets andel (fakturorna mot försäljningen de senaste cirka två månaderna) – bland kända poster och i
  *Kvar efter moms och tryck*, och för den beräknade försäljningen i prognosen, två veckor efter försäljningen. Kundfakturor
  skrivs efter trycket och räknas därför som tryckta en vecka före fakturadatumet (`PRINTER.customerLagDays`).
  *Kvar när allt har kommit in* är kassan minus moms och tryck, plus obetalda kundfakturor och pengar Shopify ska betala ut,
  minus obetalda leverantörsfakturor och momsen på kundfakturorna (den blir skuld först när de betalas). Momsen är Shopify och
  kundfakturor minus momsen på svenska fakturor och kvitton; köp från andra EU-länder är omvänd skattskyldighet och tar ut sig själv.
  Momsen räknas med kontantmetoden, som Transfercraft använder: kundfakturor på betaldagen, Shopify på utbetalningsdagen
  (leverantörsfakturor på fakturadatum – de betalas inom några veckor). Momsen på fakturor läses ur PDF:en (`vatFromText`). Sista dag är den 12:e andra månaden efter kvartalet (17 augusti). Ett kvartal
  räknas som betalt när en dragning till Skatteverket syns på kontot.
- **Fortnox** (kopplas under *Kassaflöde*, `src/services/fortnox.ts`): kundfakturor läses via API:t, varje morgon och på knapptryck.
  Skapa en integration i Fortnox Developer Portal med behörigheten Faktura och redirect URI `https://<adress>/auth/fortnox/callback`, sätt
  `FORTNOX_CLIENT_ID` och `FORTNOX_CLIENT_SECRET` och klicka på *Koppla Fortnox*. Tills det är gjort uppskattas kundfakturornas moms ur
  bankgiroinsättningarna.
- **Bankutdrag**: ladda upp Nordeas CSV. Betalningar som anger fakturanummer eller OCR och stämmer med mottagare och belopp
  bockas av direkt, liksom Shopify-utbetalningar; osäkrare träffar granskar man och bockar av själv. Shopify-utbetalningar
  känns igen på belopp och datum (några dagar efter utbetalningen).
  Kortköp ("Kortköp 260927 FACEBK *KL2BT764J4") kopplas till sina kvitton – Meta via referensnumret som står
  både på kvittot och kortköpet, övriga via butik, datum och belopp (för EUR-kvitton en rimlig kurs). Beloppet
  i SEK, bankdatumet och kursen sparas på kvittot och följer med i CSV-exporten. Kortköp utan kvitto listas
  separat. Google Ads drar kortet löpande och resten efter månadsskiftet – de dragningar som tillsammans blir
  exakt månadsfakturans belopp kopplas till fakturan (filen behöver täcka hela månaden plus några dagar).

## Roller

| Roll | Kan |
|------|-----|
| Administratör | Allt, inklusive radera fakturor, användare, avsändare och underhåll |
| Bokförare | Se fakturor, ladda ner PDF/ZIP/CSV, ändra status, läsa in bankutdrag, skapa betalfiler |

Det inbyggda kontot `admin@afort.local` har `AUTH_TOKEN` som startlösenord. `AUTH_TOKEN` fungerar
alltid som reservnyckel för det kontot (om lösenordet tappas bort) och som `Authorization: Bearer`
för API:et.

## Utveckling

```bash
cp .env.example .env      # fyll i värden
npm install
npm run dev               # bygger CSS och startar med hot reload på http://localhost:3000
npm run typecheck
```

Stilar: Tailwind byggs till en statisk fil (`npm run build:css`) från `src/styles/app.css` och
klasserna i `src/views`. Återkommande komponenter (`.btn`, `.card`, `.input`, `.badge` …) finns i
`src/styles/app.css`. Ikoner: `<span class="icon">namn</span>` (Material Symbols) – ikonfonten
begränsas automatiskt till de ikoner som används i vyerna.

## Drift (Railway)

- Bygg: `npm install && npm run build`, start: `node dist/index.js` (en enda tjänst – Gmail-hämtningen
  körs i samma process).
- Persistent volym monterad på `/data`; sätt `DATABASE_PATH=/data/invoice.db`. Databas, PDF:er,
  kvitton, Shopify-underlag och betalfiler ligger där.
- PDF:er visas med PDF.js (kopieras från `pdfjs-dist` till `public/vendor/pdfjs` vid bygge).
- Miljövariabler: se `.env.example`. `DEBTOR_IBAN` och `ORG_NUMBER` krävs för giltiga betalfiler.
- Gmail kopplas under *Inställningar → Gmail-koppling*; spara den refresh token som visas som
  `GMAIL_REFRESH_TOKEN`.

Avsändarreglerna ligger i databasen. `src/config/gmail-rules.json` används bara för att fylla en tom
databas första gången.
