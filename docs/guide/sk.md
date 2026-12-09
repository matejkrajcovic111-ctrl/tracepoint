# Návod na použitie

tracepoint je spoločné pracovisko na kreslenie nad mračnami bodov: jeden server drží projekty, skeny a kresbu a
každý pracuje v prehliadači. Návod je pre oba druhy účtov. Všetko, čo môže urobiť len hlavný používateľ, je v
aplikácii **červené** a jeho časť je tu označená *hlavní*. Aplikácia je po slovensky alebo po anglicky (ponuka
Zobrazenie alebo prihlasovacie okno). Inštalácia servera: `docs/INSTALL.md` (anglicky).

## Účty a prihlásenie

- **Hlavný**: vidí všetky projekty, pridáva skeny, kreslí pracovné oblasti a prideľuje ich pracovníkom, spravuje
  účty a vrstvy, čistí a klasifikuje mračná, vysypáva kôš.
- **Pracovník**: vidí len projekty, do ktorých je pridaný, a pracuje len vo svojich pracovných oblastiach: vidí ich
  mračno a kresbu v nich a okolo nich. Nemá pohľad na celý projekt, panel Projekt ani panel Pracovné oblasti.

Prvý hlavný účet vytvorí inštalátor, ktorý sa spýta na jeho používateľské meno a heslo (ak bežal bez terminálu: s
inštalačným kódom, ktorý vypísal; je aj v `setup-code.txt` v dátovom priečinku). Potom hlavný používateľ pridáva ľudí v časti **Používatelia** na stránke projektov: používateľské meno,
meno, heslo a rola; tam vie účet aj premenovať, nastaviť nové heslo, zmeniť rolu alebo účet vypnúť (Aktívny). Vlastné
heslo si každý zmení v **Projekt → Zmeniť heslo…**.

**Prvýkrát na počítači**: otvorte adresu, ktorú ste dostali (`http://…:3400/`). Stránka vás požiada raz spustiť
`trust-tracepoint.cmd` (Windows sa opýta, či nainštalovať certifikát: Áno) a znova otvoriť prehliadač; odvtedy
adresa vedie rovno do zabezpečenej (https) aplikácie. Prihlásenie v prehliadači platí 30 dní, no po 7 dňoch bez použitia skončí. Heslo má aspoň 10 znakov a nesmie obsahovať používateľské meno. Všetko, čo nakreslíte, sa hneď uloží na server: tlačidlo Uložiť nie je.

## Projekty

Stránka projektov ukazuje každý projekt, ktorý môžete otvoriť, ako kartu s obrázkom jeho mračien zhora (sever hore),
počtom skenov a bodov a dátumom. Obrázok sa nakreslí znova po novom alebo zmenenom skene. Kliknutím na kartu projekt
otvoríte. **Návod** otvorí tento návod na vlastnej karte v jazyku aplikácie (`/navod` po slovensky, `/guide` po
anglicky; oba sa otvoria aj bez prihlásenia). Logo tracepoint vľavo hore vždy vedie späť sem; malé číslo vedľa neho
je verzia.

*Hlavní používatelia* vidia na stránke projektov viac:

- **Nový projekt**: názov a popis.
- **Používatelia**, **Kôš** a ponuka projektu: **⋯** na jeho karte alebo pravé tlačidlo na nej: Otvoriť, Pracovné
  oblasti…, Premenovať…, Priradiť používateľov…, Vyčistiť šum…, Klasifikovať…, Export mračna bodov…, Zahustenie
  zobrazenia…, Vymazať….
- **Priradiť používateľov**: zaškrtnutí pracovníci uvidia projekt vo svojom zozname a pracujú iba v pracovných
  oblastiach, ktoré im pridelíte. Hlavní používatelia vidia vždy všetky projekty.
- **Vymazať**: na potvrdenie napíšte názov projektu. Projekt ide aj so skenmi do koša, odkiaľ sa dá obnoviť, kým ho
  kôš natrvalo nevymaže.

## Pridanie skenov (hlavní)

Otvorte projekt a zvoľte **Mračno bodov → Pridať skeny…** alebo **Pridať skeny** hore v paneli Projekt.

- **LAS / LAZ súbory**: súbory skenu v ich súradniciach (S-JTSK zostáva záporné, tak ako boli nahrané). Viac súborov
  môže tvoriť jeden sken, napr. dlaždice jedného letu. Samostatné lety alebo merania pridajte ako samostatné skeny.
- **Názov skenu** (pri jednom súbore z jeho názvu) a **Typ skenu**: Dron, SLAM, Terestrický alebo Iný.
- **Máte k tomuto skenu fotky?** Odpovedzte **Áno, vybrať priečinok…** alebo **Bez fotiek** (pozri *Fotky skenov*).

Ten istý sken sa do projektu nedá pridať dvakrát: keď už je v projekte sken s rovnakým názvom alebo ten istý súbor
(názov a veľkosť), dialóg povie ktorý a nenahrá ho. Ak nový sken nahrádza starý, starý najprv vymažte.

Nahrávanie beží na pozadí a vidno ho v paneli Projekt s percentami, rýchlosťou a zostávajúcim časom; kliknutím
uvidíte podrobnosti alebo ho zrušíte. **Kartu nechajte otvorenú, kým sa nahrávanie neskončí: zatvorenie alebo
obnovenie karty ho zastaví.** Každý sken sa potom na serveri prevedie pre prehliadač, jeden po druhom (stav je v
paneli Projekt). Kliknutím na sken uvidíte podrobnosti a záznam prevodu. Každý prevod najprv vypočíta normály bodov
pre **Tieňovanie** (v stave „normály na tieňovanie“), čo pri veľkom skene pridá pár minút; ak to nejde (málo miesta na
disku), sken sa prevedie bez nich. Skeny spred verzie 1.1 dostanú normály raz na pozadí, jeden po druhom a až po inej
práci: medzitým sa dajú prezerať a panel Projekt ukazuje „Hotové · pridáva sa tieňovanie“ s priebehom alebo
„Hotové · tieňovanie čaká“. Neúspešný prevod sa dá skúsiť znova; sken sa
dá premenovať alebo vymazať (**⋯**). Skeny môžete pridávať kedykoľvek: v pracovných oblastiach, ktoré prekrývajú, sa
ukážu hneď po prevode.

## Fotky skenov (hlavní)

Lixel K1 robí na každom mieste dve fotky „rybie oko“; Lixel Studio ich ukladá do priečinka s výsledkami skenu
(`FINISHED\<zákazka>\P2\ResultData<sken>_0\<sken>`, priečinky `images\camera_0` a `images\camera_1`, ich polohy v
`img_traj.csv`). tracepoint ich posiela v plnej veľkosti (4000 × 3000 px), čo najostrejšie pre fotky v 3D pohľade.

Fotky skenu sa vyberajú v dvoch krokoch: najprv jeho **priečinok images…**, potom **img_traj.csv…**, súbor vedľa
tohto priečinka. Vyberte priamo priečinok images, nie priečinok nad ním: prehliadač vypíše každý súbor vo vybranom
priečinku skôr, než ich tracepoint uvidí, a priečinok zákazky ich má desaťtisíce (perspektívnych pohľadov z Lixel
Studia je trikrát viac ako fotiek), čo môže prehliadač zaseknúť alebo až zhodiť. Celý priečinok s výsledkami skenu
funguje tiež, len pomalšie; img_traj.csv sa vtedy nájde sám.

- Pri pridaní skenu odpovedzte **Áno, vybrať ich** a vyberte oboje; fotky sa nahrajú po skene.
- **Fotky** hore v paneli Projekt vypíšu skeny projektu s tým, čo už server má; vyberte fotky skenov, ktoré chcete
  poslať, a stlačte **Nahrať fotky**. Tlačidlo s fotoaparátom v riadku skenu urobí to isté pre jeden sken.

Pred odoslaním tracepoint skontroluje, že sú to fotky, ktoré uvádza img_traj.csv, a že vznikli na tomto skene (do
30 m od jeho mračna), takže fotky iného skenu odmietne. Prehliadač sa raz opýta, či smie priečinok čítať; čítajú sa
len fotky, nikdy súbory skenu.
Fotky počkajú, kým sa sken nahráva alebo prevádza, a potom pokračujú samy. Opätovný výber priečinka pošle len to, čo
server ešte nemá, čím sa dokončí aj prerušené nahrávanie. Riadok skenu ukazuje, koľko má fotiek (oranžovo, kým
niektoré chýbajú). Fotky ostávajú so skenom aj v koši.

> Fotky sa kladú na mračno podľa kalibrácie objektívu tohto skenera, ktorá je zabudovaná v tracepointe. Fotky z iného
> K1 alebo z tohto po servise môžu byť trochu mimo mračna; povedzte to tomu, kto spravuje server.

## Obrazovka

- **Horná lišta**: logo (späť na projekty), verzia, projekt alebo pracovná oblasť a ponuky **Súbor**, **Upraviť**,
  **Zobrazenie**, **Kresliť**, **Zmeniť**, **Výpočty**, **Mračno bodov** (hlavní) a **Projekt**. Vpravo: svetlá /
  tmavá téma, **celá obrazovka**, vaše meno a rola, odhlásenie.
- tracepoint sa otvorí v **jednoduchšom rozhraní**: hlavné nástroje majú názov pod ikonou, príkazový riadok je jeden
  pás pod 3D pohľadom, panel Mračno bodov ukazuje bežné nastavenia (ostatné pod **Rozšírené**) a panely Mračno bodov
  a CAD sú na začiatku zatvorené (otvoríte ich cez **Zobrazenie → Okná**). Pri prvom spustení ukáže prehliadka v
  štyroch krokoch základy; **Zobrazenie → Ukázať prehliadku znova** ju zopakuje. **Zobrazenie → Klasické rozhranie**
  vráti predchádzajúce rozloženie so všetkými panelmi nástrojov a panelmi; každé rozhranie si pamätá vlastné
  rozloženie.
- **Celá obrazovka** (tlačidlo alebo **Zobrazenie → Celá obrazovka**) skryje karty a adresný riadok prehliadača; to
  isté tlačidlo alebo `Esc` ich vráti. Rovnako funguje `F11` a vtedy `Esc` ostáva voľné na zrušenie príkazu.
  tracepoint vo vlastnom okne ako program: v Chrome alebo Edge v ponuke prehliadača nainštalujte stránku ako
  aplikáciu.
- **Panely nástrojov** pod ňou, ako v QGIS: **Navigácia** (šípka na výber, ruka), **Kreslenie**, **Úpravy**,
  **Meranie**, **Mračno bodov** a **Projekt** (hlavní). Panel presuniete ťahaním za bodkovaný úchop; v úzkom okne sa
  zalomia do druhého riadka. Pravým tlačidlom na paneloch alebo cez **Zobrazenie → Panely nástrojov** ich zapnete a
  vypnete.
- **3D pohľad** v strede. Modré **i** vľavo dole je **značkový kľúč** (STN 01 3411): kódy mapových značiek a ich názvy
  (313 jednotlivý strom, 527 dopravná značka, …); napíšte kód alebo časť názvu. Tlačidlá vpravo dole sú Google Mapy,
  Street View, miesta fotiek a severka; kocka vpravo hore je orezávací box (hlavní).
- **Panely** okolo 3D pohľadu: vľavo **Projekt** (hlavní), **Vrstvy** a **Pracovné oblasti**; vpravo **Vlastnosti**,
  **Mračno bodov**, **CAD** a **Nástroj**; dole **Príkazový riadok**. Veľkosť zmeníte ťahaním deliacej čiary, kartu
  pretiahnete na iný panel alebo na okraj (rozdelí ho). **×** panel zavrie; **Zobrazenie → Okná** ho znova otvorí a
  **Zobrazenie → Okná → Obnoviť rozloženie panelov** vráti všetko na miesto (aj panely nástrojov). Karta, na ktorú sa
  názov nezmestí, ho ukáže skrátený; celý uvidíte po nabehnutí myšou.
- **Stavový riadok** dole: súradnice pod kurzorom, prichytávanie, Q-LOCK a F8, správy ako „export hotový“ (chyby
  vyskočia v okne), aktuálna vrstva (kliknutím panel Vrstvy), projekt, sieťová prevádzka a či ste online.

## Pohyb v 3D

| | |
|---|---|
| Ťahanie ľavým tlačidlom (ruka) | otáčanie okolo bodu pod kurzorom |
| Ťahanie stredným tlačidlom | posun |
| Koliesko | priblíženie ku kurzoru |
| Dvojklik | prelet k bodu pod kurzorom |
| `Ctrl+R` | celý projekt v pohľade (Zobrazenie → Obnoviť pohľad) |

Severka vpravo dole ukazuje sever. **Zobrazenie → Pohľad zhora** sa raz pozrie kolmo zhora. **Zámok pohľadu zhora**
(tlačidlo s pôdorysom na paneli Mračno bodov alebo **Zobrazenie → Zamknúť pohľad zhora**) drží pohľad kolmo zhora,
sever hore, ako pôdorys: ťahanie ľavým tlačidlom vtedy posúva namiesto otáčania. Druhým kliknutím sa zámok vypne.

**Google Mapy tu** (`Ctrl+M`) ukáže Google Mapy, satelit a zblízka, v bode pod myšou. **Street View tu**
(`Ctrl+Shift+M`) tam otvorí Street View otočené tak ako 3D pohľad; keď má sken fotky, otvorí sa tam, kade skener
prešiel najbližšie (do 40 m). Street View nejde, keď je pohľad vyššie ako 25 m nad povrchom. Oba používajú jedno
okno s mapou: raz ho presuňte na druhý monitor a ďalšie pohľady sa ukážu tam. Ak sa nič neotvorí, povoľte pre
tracepoint v prehliadači vyskakovacie okná. Poloha sa prevedie z S-JTSK na GPS asi na meter.

## Fotky v 3D pohľade

Kde má sken fotky, oranžové guľky pozdĺž cesty skenera (asi každé 3 m) ukazujú, kde vznikli (pracovník vidí tie
zo svojich pracovných oblastí); tá pod myšou sa rozsvieti
namodro. Kliknite na ňu a pohľad do nej vkĺzne: fotky pokryjú celý pohľad dookola, priesvitne nad mračnom a pod vašou
kresbou.

- Ťahaním sa rozhliadnete, koliesko približuje, kliknutie na obraz prejde na miesto najbližšie k tomu bodu, `←` `→`
  idú po trase, posuvník hore nastaví priesvitnosť fotiek, `✕` alebo `Esc` miesto opustí.
- **Fotka tu** (`Ctrl+I`) prejde na miesto najbližšie k bodu pod myšou, otočené k nemu. **Zobrazenie → Miesta fotiek
  (guľky)** (alebo tlačidlo s guľkami) guľky skryje alebo ukáže.
- Medzitým kreslite a prichytávajte ako inak: body sú stále pod fotkami (kým je zapnutý kresliaci nástroj, kliknutie
  položí bod namiesto chôdze).
- Fotky sedia na bodoch asi na 1–2 cm pár metrov od miesta (presnosť polôh fotiek zo skenera); blízke steny môžu byť o
  centimeter či dva viac. Pri pohľade dozadu uvidíte človeka, ktorý skener nesie.

## Kreslenie

Napíšte príkaz do príkazového riadka a stlačte `Enter`, alebo použite ponuku či panel **Kreslenie**. Pravé tlačidlo
funguje ako `Enter`, `Esc` ruší, `Backspace` v lomenej čiare zmaže posledný vrchol.

| Príkaz | |
|---|---|
| `PO` | bod s kódom (618, 527, …) |
| `PL` alebo `3P` | 3D lomená čiara; `Enter` ukončí, `C` uzavrie |
| `CI` | kružnica: stred, potom polomer |
| `IN` | priesečník: kliknite na dve čiary, bod vznikne v ich priesečníku v pôdoryse, aj na predĺžení (výška pozdĺž prvej čiary) |
| `U` / `REDO` | späť / znova (vaše vlastné kroky; `Ctrl+Z` / `Ctrl+Y`) |

Panel **Nástroj** ukazuje aktívny nástroj. Pri bodoch drží **Kód bodu**: každý bod dostane ďalšie z vašich čísel
(váš blok: 10001…, 20001…) a tento kód; kód ostáva pre ďalšie body. So zaškrtnutým **Body vo vrcholoch** dostane bod
aj každý vrchol novej lomenej čiary (s číslom, bez kódu: kód majú len jednotlivé body).

## Prichytávanie a pomôcky

Všetko v stavovom riadku:

- **Prichytávanie**: PNT (bod mračna, výška spriemerovaná z okolitých bodov), END, MID, CEN, NEA, PER, INT. Každé sa
  dá zapnúť alebo vypnúť; `F3` prepne všetky. Pri kurzore vidno značku a názov prichytenia.
- **Q-LOCK**: podržte `Q` a výška pod kurzorom sa zamkne; jemná modrá rovina ukazuje túto výšku v mračne a ďalšie
  kliky padnú na ňu.
- **F8**: úseky lomenej čiary kolmo (90°) na predchádzajúci.
- **LWT**: čiary hrubé podľa **hrúbky čiary** ich vrstvy (panel Vrstvy); vypnuté, všetky čiary rovnako.
- **Zadaná dĺžka**: počas kreslenia napíšte číslo a `Enter`: ďalší bod padne v tejto vodorovnej vzdialenosti smerom ku
  kurzoru (pri kružnici: polomer).
- **Meranie pri kurzore**: pri kreslení a posúvaní úchopov vodorovná dĺžka (d), 3D dĺžka (s), prevýšenie (Δh) a sklon
  od posledného bodu ku kurzoru. Ktoré sa ukazujú: panel **CAD**.

## Výber a úpravy

- **Kliknutím** vyberiete objekt; `Shift` pridá, `Ctrl` odoberie, `Esc` zruší výber, `Ctrl+A` vyberie všetko.
- **Výberové okno** (šípka alebo počas príkazu): kliknite do prázdna, potom na druhý roh. Doprava: okno, objekty celé
  vnútri. Doľava: pretínanie, objekty vnútri alebo dotknuté.
- **Úchopy**: štvorčeky vo vrcholoch vybraného objektu. Kliknite na jeden a potom na nové miesto; body v tom vrchole
  idú s ním.
- `Delete` zmaže výber.
- Panel **Vlastnosti**: typ, vrstva, dĺžky (2D, 3D), plocha uzavretých tvarov, Δh, číslo, kód a X Y Z bodu, kto ho
  nakreslil. Tu zmeníte vrstvu alebo kód bodov celého výberu.

## Príkazy na zmenu

Ponuka **Zmeniť**, panel **Úpravy** alebo príkazový riadok, ako v AutoCADe. Každý príkaz je jeden krok späť; výšky sa
zachovajú alebo dopočítajú; body v posunutých vrcholoch idú s nimi.

| Príkaz | | Príkaz | |
|---|---|---|---|
| `M` | posunúť | `TRIM` / `TR` | orezať (kliknite na časti, ktoré majú odpadnúť) |
| `C` | kopírovať | `EX` | predĺžiť |
| `R` | otočiť | `BREAK` / `BR` | prerušiť medzi dvoma bodmi (časť, ktorá odpadne, je červená) |
| `SC` | zmeniť mierku | `SP` | rozdeliť v bode |
| `MI` | zrkadliť | `JOIN` / `J` | spojiť nadväzujúce kusy do jednej lomenej čiary |
| `OF` | odsadiť (offset) | `X` | rozložiť lomenú čiaru na úsečky |
| `AV` / `DV` | pridať / zmazať vrchol | `MA` | prevziať vlastnosti (vrstvu) |
| `SS` | vybrať podobné | `ALL` | vybrať všetko |
| `DI` | zmerať vzdialenosť | | |

**Zmerať vzdialenosť** (`DI`, pravítko), ako DIST v AutoCADe: klikajte na body (prichytávanie funguje). Po každom
kliknutí príkazový riadok ukáže posledný úsek: dĺžku na mape **d**, 3D dĺžku **s**, prevýšenie **Δh** a sklon, od
druhého úseku aj súčty. Zmeraná čiara ostane na obrazovke s hodnotami zaškrtnutými v **CAD → Meranie pri kurzore** pri
každom úseku. `Enter` alebo pravé tlačidlo ju uloží ako lomenú čiaru do vašej osobnej vrstvy **MERANIE** (vznikne pri
prvom použití) aj s hodnotami; export DXF ich zapíše ako text vedľa nej. `Esc` meranie zahodí.

## Objem a plocha

**Výpočty → Objem** (`VOL`) a **Výpočty → Plocha** (`AA`) merajú nad zobrazenými skenmi; do výkresu sa nič nepridá.
Kliknite rohy obrysu (pri objeme: na teréne okolo kopy), potom `Enter` alebo pravé tlačidlo; `Esc` zruší. Server
počíta na mriežke z bodov pod obrysom a započítané bunky sa v pohľade zafarbia.

- **Objem**: základňa je rovina cez kliknuté rohy. Ukáže objem nad základňou, pod ňou a rozdiel (nad − pod),
  najvyšší a najhlbší bod a s **hustotou** (t/m³, napr. 1,6) aj tony. Pri jame ukáže materiál, ktorý chýba po
  základňu.
- **Plocha**: plocha v pôdoryse, obvod a plocha povrchu nad naskenovaným terénom.

Bunky bez bodov sa doplnia zo susedných; výsledok povie, koľko plochy to bolo.

## Komentáre a úlohy

**Výpočty → Komentár** (`KOM`): kliknite na bod, ktorého sa týka, a napíšte ho (`Ctrl+Enter` uloží, `Esc` zruší).
Zaškrtnutím **Úloha** z neho urobíte úlohu, priradíte ju niekomu a keď je hotová, zaškrtnete **Hotovo**. Špendlíky
sú v 3D pohľade: modrý komentár, oranžová otvorená úloha, zelená hotová. Panel **Komentáre** ich vypíše (**Všetky**,
**Otvorené úlohy**, **Moje úlohy**); kliknutím na jeden tam preletíte. Všetci v projekte vidia zmeny hneď; pracovník
vidí, pridáva a dozvie sa len o tých vo svojich pracovných oblastiach a úlohu možno dať len niekomu, kto ju vidí.

## Vrstvy

Panel **Vrstvy** (tlačidlo vrstiev alebo názov vrstvy v stavovom riadku) je tabuľka ako Správca vlastností vrstiev v
AutoCADe: zelená fajka pri aktuálnej vrstve (tam ide nová kresba), **Názov**, **Zap.** (žiarovka), **Zamk.** (zámok),
**Farba** (číslo farby AutoCADu alebo vlastná farba), **Typ čiary**, **Hrúbka čiary**, **Popis**.

- Kliknutím na hlavičku sa zoradí (znova: opačne; vrstva 0 ostáva hore). Kliknutím riadok vyberiete, dvojklikom ho
  nastavíte ako aktuálny. Žiarovka a zámok sa prepínajú kliknutím; kliknutím na farbu, typ čiary, hrúbku alebo popis
  (alebo na ceruzku) vrstvu zmeníte.
- Tlačidlá nad tabuľkou: nová vrstva, vymazať, nastaviť ako aktuálnu, vlastnosti vrstvy, export vrstiev (prázdne DXF
  len s týmito vrstvami, na začatie výkresu v AutoCADe; aj **Súbor → Export vrstiev**) a hľadanie.
- Vrstvy projektu sú spoločné. Nové vrstvy pracovníka sú **osobné**: vidí ich len on a hlavní používatelia. Hlavný
  môže pri novej vrstve zaškrtnúť **Len pre mňa (osobná vrstva)**.
- *Hlavní* môžu načítať tabuľku vrstiev z DXF; uloží sa do **knižnice vrstiev**, z ktorej si neskorší projekt vezme
  vrstvy, ktoré ešte nemá.

## Import a export

Ponuka **Súbor**.

- **Importovať DXF alebo TXT…**: z DXF úsečky, body, kružnice a 2D/3D lomené čiary (oblúky sa zmenia na kúsky lomenej
  čiary; texty a bloky sa len spočítajú, nenačítajú), alebo TXT/CSV bodov (`číslo Y X Z kód` alebo `číslo X Y Z kód`,
  oddeľovač sa zistí sám). Najprv uvidíte náhľad, čo v súbore je. Vrstvy z DXF sa zachovajú, alebo všetko ide do jednej
  vrstvy; súbor bez výšok sa dá dať do zvolenej výšky; body s číslami, ktoré už existujú, môžu dostať nové. Jeden krok
  späť.
- **Exportovať…**: DXF (AutoCAD 2000) **3D** (skutočné výšky, 3D lomené čiary) alebo **2D** (len x a y, Z = 0), s
  popismi bodov (číslo, výška, kód); alebo TXT (body: `číslo Y X Z kód`, 3 desatinné miesta) so zvoleným
  oddeľovačom. Všetky viditeľné vrstvy, vybrané vrstvy alebo len výber. Celý výkres naraz: **Súbor → Export DXF 3D /
  2D**.
- **Export mračna bodov (LAS/LAZ)…**: body v plnom rozlíšení v S-JTSK, s triedami, farbami a intenzitou. *Hlavní*:
  vybrané skeny (spoja sa do jedného súboru), vnútro orezávacieho boxu alebo otvorená pracovná oblasť; aj zo stránky
  projektov. *Pracovníci*: body svojej pracovnej oblasti. LAZ je asi 5- až 10-krát menší ako LAS. Dajú sa exportovať
  len vybrané triedy (napr. len terén po klasifikácii). Súbor sa vytvorí na serveri, objaví sa v dialógu s tlačidlom
  **Stiahnuť** a uchová sa deň.

## Pracovné oblasti

*Kreslia ich hlavní používatelia, pracujú v nich pracovníci.*

1. Hlavný nakreslí oblasť tlačidlom **Pracovná oblasť** alebo príkazom `AREA`, ako pri čistení polygónom: klikajte
   rohy nad 3D pohľadom (ťahaním sa pohľad stále otáča, koliesko približuje). Každý roh sa prichytí k bodu mračna,
   na ktorý kliknete. Pri obryse inej oblasti vezme jej roh alebo bod presne na jej hrane (značka ukáže ktorý), takže
   susedné oblasti majú spoločnú hranicu. `Enter`, pravé tlačidlo alebo dvojklik uzavrie, `Backspace` odoberie
   posledný roh, `Esc` zruší. Oblasťou sa môže stať aj vybraná uzavretá lomená čiara. Názov, pracovník a farba.
   Oblasti sa neprekrývajú (spoločná hranica je v poriadku), majú najviac 200 rohov a jeden pracovník môže mať viac
   oblastí.
2. Oblasť je **hotová hneď**: nič sa neorezáva ani neprestavuje. Jej pohľad ukazuje skeny projektu a všetko mimo
   obrysu oblasti je skryté, v celej výške. Neskôr pridané, vyčistené alebo zmazané skeny sa v oblasti prejavia
   samy.
3. Pracovník otvorí projekt a ocitne sa vo svojej oblasti (alebo si vyberie) a vidí len mračno vnútri nej a kresbu v nej
   a okolo nej. Prehliadač načíta skeny, ktorých sa oblasť dotýka; výber, prichytávanie a meranie siahajú len na body
   vnútri oblasti. Všetko, čo nakreslí alebo zmení, musí ležať celé vnútri oblasti (hranica sa počíta): server
   odmietne čokoľvek, čo siaha von, aj zadané súradnice a importy. Kresba v oblasti patrí oblasti; kresba celého projektu sa ukáže v každej oblasti, ktorej sa dotýka.
4. Hlavní vidia kresbu všetkých naživo a oblasti ako farebné priehľadné bloky (tlačidlo s okom na paneli Projekt
   alebo panel **Pracovné oblasti** na jednotlivé oblasti). Keď oblasť pridelíte inému pracovníkovi, nový môže meniť
   všetko v nej, aj kresbu predchádzajúceho.
5. **Úprava oblasti** (hlavní): ceruzka v paneli **Pracovné oblasti** ukáže úchop na každom rohu a **+** v strede
   každej hrany. Kliknite roh, potom jeho nové miesto (prichytávanie ako pri kreslení); roh susednej oblasti na tom
   istom mieste sa pohne s ním, takže posunom spoločnej hranice sa jedna oblasť zväčší a druhá zmenší. **+** pridá
   roh (pri spoločnej hrane aj do susednej); kliknutý roh a `Delete` ho odoberie (ostanú aspoň 3); roh položený na
   susedný roh sa s ním zlúči (stavový riadok to oznámi). **Posunúť oblasť**: základný bod, potom cieľ. Každý krok
   sa uloží hneď; `Ctrl+Z` / `Ctrl+Y` vráti a zopakuje zmeny obrysu (nikdy nie vašu
   kresbu), `Esc` zruší
   posun alebo ukončí úpravu. Zmenu, po ktorej by sa oblasti prekrývali, server odmietne. Kresba, ktorej sa oblasť
   už nedotýka, prejde do oblasti, ktorá ju teraz pokrýva, alebo do celého projektu; kresba, ktorej sa ešte dotýka,
   ostane. Pracovníci uvidia nový obrys hneď.
6. **Postup** na obrazovke Pracovné oblasti: koľko objektov v oblasti nakreslil jej pracovník, koľko zmien bolo za
   posledný týždeň, kedy a kto naposledy niečo zmenil (oranžovo po 3 dňoch) a stĺpčeky zmien za posledných 14 dní.

## Kto čo nakreslil a kedy

- **Vlastnosti** pri jednom vybranom objekte ukážu, kto ho nakreslil a kedy a kto ho naposledy zmenil.
  **História…** vypíše každú zmenu: kedy, kto a čo (nakreslený, tvar alebo poloha, vrstva, kód, zmazaný, obnovený).
  Pracovník vidí históriu objektov vo svojej oblasti.
- Hlavný v histórii obnoví ktorúkoľvek staršiu verziu, aj zmazaného objektu (**Obnoviť**). Obnovenie je jeho vlastná
  zmena, takže ho **Späť** (`Ctrl+Z`) vráti.
- **Projekt → Posledné zmeny…** (hlavní): posledných 200 zmien v projekte, od najnovšej, aj len jedného človeka.
  **Ukázať** objekt vyberie a priblíži; **História…** otvorí jeho históriu.
- **Zobrazenie → Farby podľa autora** (hlavní): každý objekt vo farbe svojho autora a vľavo dole zoznam mien. Kliknutím
  na meno zostane farebná len jeho kresba; druhým kliknutím sa vrátia všetci.

## Panel Mračno bodov

Ako vyzerá mračno, len pre vás (ukladá sa k účtu). **Obnoviť** hore vráti predvolené nastavenia.

- **Body**: tvar (Štvorec, Kruh, Paraboloid), veľkosť podľa (Adaptívna alebo Pevná) a veľkosť.
- **Farba**: **RGB** (farby skenera), **Výška**, **Intenzita**, **Klasifikácia** (s legendou: odškrtnutím sa trieda
  skryje, len vám; ostane skrytá aj v RGB a ostatných farbách, kde **Zobraziť všetky** vráti všetky triedy;
  skeny, ktoré neboli klasifikované, sa ukážu vždy celé) a:
  - **Sken**: každý sken vlastnou farbou. Kde sa skeny prekrývajú, stena či obrubník videné dvakrát v dvoch farbách
    znamenajú, že skeny nesedia.
  - **Výška** má dve voľby. **Pásma** (0,1 až 2 m) opakujú farby v každom pásme ako vrstevnice, takže obrubníky,
    schody a sklony vidno ako pruhy. **Od: Terénu** farbí výšku nad vlastným terénom každého skenu namiesto výšky nad
    morom, takže obrubníky a nízke múry vyniknú aj na svahovitej ulici. Povrch terénu sa na serveri vypočíta prvýkrát
    (minúta či dve na sken; panel to napíše) a po čistení či klasifikácii znova.
  - **Čas**: kedy bol bod zaznamenaný, od začiatku po koniec každého skenu. Kde ste miestom prešli dvakrát, stretnú sa
    dve farby; dve posunuté kópie tej istej plochy znamenajú, že skener ušiel.
- **Jas**: najviac zosvetlí tmavé plochy, napr. šupátka na tmavej ceste.
- **Eye-Dome Lighting**: tieňuje hrany, aby tvary lepšie vynikli; sila a polomer.
- **Tieňovanie**: ako v 3Dsurvey je plocha tmavšia, čím viac sa od vás odvracia, takže steny, obrubníky a sklony
  striech vyniknú aj v RGB; **Sila** určuje, nakoľko. Predvolene zapnuté. Funguje na skenoch, ktoré majú normály; tie
  server pridá každému skenu (pozri *Pridanie skenov*), dovtedy sa sken zobrazuje bez tieňovania.
- **Hladké hrany**: vyhladí okraje čiar a bodov (predvolene zapnuté). Pri zmene sa stránka znova načíta; ak je
  zobrazenie na slabom počítači pomalé, vypnite ich.
- **Kataster → Parcely (C-KN)**: hranice a čísla parciel z katastra okolo mračien (rozsah každého skenu plus zvolený **Dosah**: 30, 100, 250 alebo 500 m, predvolene 100),
  azúrovou, od rohu k rohu po teréne a nad mračnom, na orientáciu. Údaje sú od ÚGKK SR (CC BY 4.0), občas aktualizovaná kópia: nie
  je to podklad na meranie, bez vlastníkov. Predvolene vypnuté.
- **Pozadie**: Čierne, Tmavosivé, Sivé, Biele (jednofarebné pozadie zachová skutočné farby bodov: vyberte to, na
  ktorom body vyniknú najlepšie), tmavý **Prechod** hore svetlejší, alebo **Podľa témy** (svetlá / tmavá).
- **Kvalita**: **Body na obrazovke** (1 až 30 miliónov; viac detailov potrebuje výkonnejšiu grafickú kartu) a
  **Detail do diaľky** (×0,5 až ×4; vyššie načíta jemné úrovne už z väčšej diaľky). **Zahustiť zobrazenie** sa ukáže,
  len keď hlavný niektoré skeny zahustil (pozri nižšie); každý si ho môže vypnúť.

Uložené mračno má vždy plnú kvalitu skenera: tieto voľby menia len to, koľko z neho a ako sa vykreslí.

## Panel CAD

Ako vyzerá kresba a ako pomáha, len pre vás: tvar, farba (podľa vrstvy alebo vlastná) a veľkosť bodov výkresu;
**popisy** bodov (číslo, kód, výška) a veľkosť písma; ktoré hodnoty ukazuje **Meranie pri kurzore**; a veľkosť
nitkového kríža.

## Orezávací box a čistenie mračna (hlavní)

**Orezávací box**: tlačidlo s kockou vpravo hore v 3D pohľade (aj na paneli a v ponuke Mračno bodov) ukáže box, ktorý
skryje mračno mimo neho. Ťahaním strany pravým tlačidlom ju posuniete, ťahaním hrany box otočíte; `Ctrl` + pravé
tlačidlo posunie celý box, `Ctrl` + ľavé ho posúva; `Ctrl+↑/↓` a `Ctrl+←/→` posúvajú a otáčajú po krokoch (so
`Shift` jemnejšie). **Mračno bodov → Ponechať vnútri… / Odstrániť vnútri…** týmto boxom mažú.

**Čistenie polygónom** (tlačidlo s lasom alebo **Mračno bodov → Čistenie polygónom**): klikajte rohy cez 3D pohľad
(otáčať a približovať sa dá ďalej); `Enter`, pravé tlačidlo alebo dvojklik polygón uzavrie, `Backspace` odoberie
posledný roh, `Esc` ho zruší. Polygón vyberie mračno v celej hĺbke (nikdy nie za kamerou): jeho body sa sfarbia na
červeno. Otočte pohľad a nakreslite ďalšie polygóny; sčítajú sa. Lišta hore potom ponúkne **Vymazať vybrané**,
**Vymazať ostatné** (ostanú len body vnútri, v skenoch, do ktorých polygóny zasahujú) a **Zrušiť výber**.

**Čakajúce mazania.** Mazanie (boxom alebo polygónmi) je okamžité: body hneď zmiznú všetkým, nič sa ešte
neprestavuje. Lišta dole v 3D pohľade ukáže, koľko ich čaká, s tlačidlami **Vrátiť posledné** a **Použiť čistenie**.
Použitie (aj **Mračno bodov → Použiť čistenie…**) prestaví každý zmenený sken raz so všetkými jeho mazaniami. **Každý
sken je počas prebudovania skrytý (niekoľko minút); predošlá verzia ide do koša.** Zaškrtnite **Automaticky o** a
zvoľte čas, ak sa majú použiť každý deň (čas servera; ak bol server vtedy vypnutý, hneď ako znova beží). Kým sa
nepoužijú, export bodov zmazané body tiež vynechá; pracovné oblasti ukážu zmenu po použití. V projekte môže čakať
najviac 32 mazaní.

## Čistenie šumu (hlavní)

Na stránke projektov pravé tlačidlo na projekte → **Vyčistiť šum…**. Odstráni zatúlané body s príliš málo susedmi:
prach a hmyz vo vzduchu, ľudí a autá zachytené na okamih, odrazy za sklom. Celých ľudí či autá, ktoré skener zachytil
hustými bodmi, neodstráni; tie orežte boxom.

- **Spustiť náhľad** prejde všetky skeny bez zmeny a povie, koľko bodov by odstránila každá sila, s mapou, kde sú tieto
  body červené.
- **Sila**: **Mierne** (menej ako 6 susedov do asi 60 cm; asi 0,01 % skenu; začnite ním), **Stredne** (menej ako 10 do
  asi 45 cm; asi 0,1 %) alebo **Silno** (menej ako 20 do asi 30 cm; asi 0,5 %). Riedke skutočné veci (drôty, tenké
  stĺpy, vzdialený terén) môžu vyzerať ako šum: po čistení ich skontrolujte.
- **Skeny**: len tie nevyčistené od nahratia (karta aj dialóg ukazujú koľko), všetky znova, alebo zaškrtnuté. **Nové
  nahraté skeny čistiť automaticky** vyčistí každý nový sken zvolenou silou hneď po prevode.
- **Zastaviť** zruší čakajúce skeny (ten, ktorý sa práve prestavuje, sa dokončí). **Vrátiť čistenie** vráti skeny do
  stavu pred čistením, kým je stará verzia v koši.

**Sken je počas prebudovania skrytý; predošlá verzia ide do koša, odkiaľ sa dá vrátiť, kým ho kôš nevymaže.**

## Klasifikácia (hlavní)

Na stránke projektov pravé tlačidlo na projekte → **Klasifikovať…**. Každému bodu priradí triedu; triedy majú kódy LAS
(2 terén, 6 budova, …), takže ich prečítajú aj iné programy.

- **Terén**: ulice, chodníky, dvory a podlahy pod všetkým, čo na nich stojí (steny, autá, stromy, ľudia); ostatné
  bude *Nezaradené*. Beží na serveri na všetkých jadrách (nájsť terén v 188 miliónoch bodov trvalo na 14 jadrách asi
  70 s; k tomu prestavba skenu). Veľké ploché strechy videné zhora sa môžu
  brať ako terén.
- **AI (model ulíc)**: budovy, nízka / stredná / vysoká vegetácia, stĺpy, autá, ploty, vodorovné značenie, vedenia,
  stĺpiky, smetné koše a ľudia, neurónovou sieťou na počítači s grafickou kartou (*klasifikačná služba*, spúšťa sa tam
  ručne). Terén nájde vyhľadávač terénu; sieť na ňom ponechá vodorovné značenie a pomenuje, čo stojí nad ním. Ponúkne
  sa, len kým služba beží; dialóg ukáže, akú grafickú kartu používa. Výsledok skontrolujte: sieť sa učila na iných
  uliciach.

Vyberte všetky skeny alebo zaškrtnuté. Každý sken sa prestavia; predošlá verzia ide do koša. Triedy nastavené predtým
inak (nie terén ani nezaradené) zostanú. **Po klasifikácii sa čistenie šumu tohto skenu už nedá vrátiť.** Výsledok
ukáže panel Mračno bodov → Farba → Klasifikácia.

## Zahustenie zobrazenia (hlavní)

Na stránke projektov pravé tlačidlo na projekte → **Zahustenie zobrazenia…** a zaškrtnite skeny. V prehliadači
každého používateľa sa medzi susedné body týchto skenov doplnia body v strede medzi nimi, takže zblízka je mračno
hustejšie. Je to len na pohľad: kreslenie sa na ne neprichytí, neexportujú sa a nič sa neukladá. Viac zaťaží grafickú
kartu; každý si ho môže vypnúť v paneli Mračno bodov → Kvalita.

## Kôš (hlavní)

Vymazané projekty a skeny a verzie, ktoré nahradilo čistenie alebo klasifikácia, idú do **Koša** na stránke projektov:
**Obnoviť**, **Vymazať natrvalo** alebo **Vyprázdniť kôš**. Veci v ňom ostávajú 7 dní, ak to nezmeníte v **Ponechať**;
potom sa natrvalo vymažú. Kôš vidia len hlavní používatelia.

## Nastavenia idú s vami

Jazyk, svetlá alebo tmavá téma, zobrazenie bodov, prichytávanie, panel CAD, panely nástrojov a rozloženie panelov sa
ukladajú k vášmu účtu a fungujú na každom počítači. Nový účet začína s predvolenými nastaveniami; čo zmeníte, platí len
pre vás.
