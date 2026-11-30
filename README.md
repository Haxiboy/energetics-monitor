# Energetics Monitor (`energy-analyzer`)

Saját otthoni energetikai elemző, fűtés-, puffertartály-, hőszivattyú- és napelem-monitorozó rendszer **Home Assistant** integrációval. A projekt egy Python **FastAPI** backendre, **SQLite** adatbázisra (`data/energy_analytics.db`), **C++** számítási és migrációs komponensekre, valamint egy moduláris webes kezelőfelületre épül.

A rendszer célja, hogy az otthoni gépészet, az épületburok és a Home Assistant mérőentitásai alapján ne csak nyers fogyasztási értékeket mutasson, hanem összehasonlítható, érthető képet adjon a fűtési mixről, a hőleadók és hőtermelők szerepéről, a hőveszteségről, a napelemes megtérülésről és a rendszerszintű állapotról.

## Főbb funkciók és képességek

* **Gépészeti és fűtési rendszer modellezés:**

  * Központi és helyi hőtermelők kezelése (pl. vegyes- vagy fatüzelésű kazán, puffertartály, hőszivattyú, gázkazán, elektromos fűtés, klíma / fancoil rendszerek).

  * Hőleadók (radiátorok, fancoilok, padló- és falfűtési körök), osztó-gyűjtő körök és térfogatáramok (`L/perc`) nyilvántartása.

  * Fűtési mix és energiaáramlások követése a különböző hőforrások és mérési pontok között.

* **Épületburok és helyiségszintű bontás:**

  * Az ingatlan alapadatai (alapterület, belmagasság), falazat és szigetelések (homlokzat, födém, lábazat, padló) rögzítése becsült hőátbocsátási tényezőkkel (`U`-érték).

  * Nyílászáró típusok definiálása és helyiségenkénti kiosztása (nyílászárók, hőleadók és helyi hőtermelők helyiségszinten).

* **Napenergia és akkumulátoros energiatárolás:**

  * Napelemes mező paraméterei (`kWp`, dőlésszög, sztringek), inverter adatok (fázisok, hibrid / on-grid / off-grid mód) és akkumulátor bank (`kWh`, feszültségrendszer, min. `SoC`, `SoH`).

  * Megtérülési és energetikai összefüggések vizsgálata a külön **Megtérülés** és **Diagramok** nézetekben.

* **Home Assistant kapcsolat és entitáscsoportosítás:**

  * Kapcsolódás a Home Assistant REST API-jához URL és Long-Lived Access Token segítségével.

  * Entitások csoportosítása és hozzárendelése úgy, hogy a különböző fogyasztás- és állapotmérő entitások ne keveredjenek össze (például a fancoilok és a helyi klímák entitásai külön kezelhetők).

* **Moduláris webes UI és 5 téma (skin):**

  * Külön nézetek: **Dashboard**, **Elemzés**, **Megtérülés**, **Diagramok**, **HA Entitások**, **Beállítások** és **Rendszerbeállítások**.

  * Váltható skinek: **HA**, **Dark**, **Light**, **Sharp** és **High-Tech**.

* **Karbantartás és beépített diagnosztika:**

  * A **Rendszerbeállítások** alatt elérhető az SQLite adatbázis séma-szinkronizálása (`data/schema.json` alapján), biztonsági mentés készítése, `VACUUM` tömörítés, beépített terminál és a hibaorientált rendszernapló (`data/system.log`).

## Hogyan működik a rendszer?

A működés négy fő rétegre bontható:

1. **Adatgyűjtés és Home Assistant integráció (`web_ui` + `core_engine`):**
   A backend a beállított Home Assistant URL és token segítségével éri el a Home Assistant entitásait és állapotait. A felhasználó a **HA Entitások** felületen csoportosítja és párosítja a releváns szenzorokat (teljesítmény-, energia-, hőmérséklet- és állapotentitásokat) a rendszer belső modelljéhez.

2. **Épület-, gépészet- és energia-modell (`data/schema.json` + SQLite):**
   A konfiguráció és a feldolgozott adatok SQLite adatbázisban (`data/energy_analytics.db`, amely a `.gitignore` miatt nincs a repóban) tárolódnak, a táblák és struktúra alapját pedig a `data/schema.json` adja. A **Beállítások** nézetben rögzített épület-, szigetelés-, nyílászáró-, gépészeti és napelemes paraméterek adják azt a kontextust, amelyhez a rendszer a mért értékeket viszonyítja.

3. **Számítási és elemző réteg (`core_engine` + `engine`):**
   A `core_engine` modulok végzik a paraméterezést, kalibrálást, energetikai összevonásokat, megtérülési és elemzési számításokat, míg az `engine/` könyvtár a C++ oldali fejléceket (`db_migrator.hpp`, `logger.hpp`) és motor-komponenseket foglalja össze.

4. **Webes megjelenítés (`web_ui/static`):**
   A FastAPI kiszolgálja a REST API végpontokat és a böngészőben futó moduláris frontendet (`index.html`, nézetspecifikus JS fájlok, `ha_theme.css` és partial sablonok). A nézetek között gyorsan lehet váltani, a kiválasztott skin pedig az egész felület megjelenését igazítja.

## Projektstruktúra

```
energetics-monitor/
├── core_engine/          # Energetikai számítások, kalibrálás, elemző és riport-logika
├── data/                 # Adatbázis-séma (schema.json); a futásidejű .db, .log és backup
├── engine/               # C++ motor fejlécek (db_migrator.hpp, logger.hpp) és komponensek
├── web_ui/               # FastAPI alkalmazás, API route-ok és statikus webes felület
│   └── static/           # index.html, ha_theme.css, JS modulok
├── .gitignore            # Futásidejű adatok, virtuális környezetek
├── README.md             # Dokumentáció
└── requirements.txt      # Python függőségek listája

```

## Telepítés és indítás

### 1. Repó klónozása

```
git clone https://github.com/karolyia79/energetics-monitor.git
cd energetics-monitor

```

### 2. Virtuális környezet létrehozása és függőségek telepítése

Mindig külön virtuális környezetet (`venv`) érdemes használni, hogy a csomagok ne keveredjenek a rendszer többi Python projektjével.

**Linux (pl. Debian / Ubuntu / Proxmox LXC):**

```
python3 -m venv venv
source venv/bin/activate
pip install --upgrade pip
pip install -r requirements.txt

```

**Windows (PowerShell):**

```
python -m venv venv
.\venv\Scripts\Activate.ps1
python -m pip install --upgrade pip
pip install -r requirements.txt

```

### 3. Alkalmazás indítása

A virtuális környezet aktiválása után indítsd el a FastAPI szervert (`uvicorn`):

```
uvicorn web_ui.app:app --host 127.0.0.1 --port 8080

```

* A `--host 127.0.0.1` csak a saját gépről engedi elérni a felületet. Ez a biztonságos alapértelmezés.

* A `--port 8080` alapértelmezett portot igény szerint más szabad portra cserélheted.

* Megnyitás böngészőben: `http://localhost:8080`.

### 4. Elérés a helyi hálózatról (biztonsági beállítások)

Ha a felületet más gépről (vagy Home Assistant `iframe`-ből) is el akarod érni, `--host 0.0.0.0`-val indítsd, de **előtte kapcsold be a jelszavas védelmet**. Enélkül bárki a hálózaton módosíthatja vagy törölheti az adatbázist, és hozzáférhet a Home Assistant kapcsolathoz.

A védelmet környezeti változókkal lehet beállítani:

| Változó | Jelentés |
| --- | --- |
| `ENERGY_UI_PASSWORD` | Ha be van állítva, minden kéréshez HTTP Basic hitelesítés kell (a böngésző bekéri). |
| `ENERGY_UI_USER` | Felhasználónév a hitelesítéshez (alapértelmezés: `admin`). |
| `ENERGY_ALLOWED_HOSTS` | Vesszővel elválasztott hosztlista (pl. `localhost,127.0.0.1,192.168.1.10`). Más `Host` fejlécű kérést nem szolgál ki (DNS-rebinding elleni védelem). |
| `ENERGY_ENABLE_TERMINAL` | `1` esetén engedélyezi a beépített terminált. **Alapból tiltva**, mert tetszőleges parancsot futtat a gépen. |

Példa (PowerShell):

```
$env:ENERGY_UI_PASSWORD = "eros-jelszo"
$env:ENERGY_ALLOWED_HOSTS = "localhost,127.0.0.1,192.168.1.10"
uvicorn web_ui.app:app --host 0.0.0.0 --port 8080
```

* A Home Assistant tokent a szerver nem adja vissza a felületnek. Mentés után a mező üres marad, és csak csere esetén kell újat beírni.

* **Home Assistant beágyazás:** a felület könnyen megjeleníthető Home Assistantban is (pl. beágyazott nézetben / `iframe` / `panel_iframe` megoldással), így egy helyen érhető el az okosotthonnal.

## Részletes konfigurálási útmutató

Az első indítás után (üres / friss adatbázissal) érdemes az alábbi sorrendben felépíteni a konfigurációt:

### 1. Home Assistant kapcsolat és entitások (**HA Entitások** fül)

1. Add meg a **Home Assistant URL**-t (például `http://homeassistant.local:8123`).

2. Hozz létre egy **Long-Lived Access Token**-t a Home Assistant felhasználói profilodban (*Profil → Biztonság → Hosszú élettartamú hozzáférési tokenek*), és másold be a token mezőbe.

3. Töltsd le / frissítsd az entitáslistát, majd csoportosítsd és rendeld hozzá a releváns mérő- és vezérlőentitásokat. Ügyelj arra, hogy a különböző fogyasztásmérők és eszközök ne kerüljenek véletlenül rossz csoportba.

### 2. Épület és helyiségek (**Beállítások → Épület & Helyiségek** fül)

1. Töltsd ki az épület alapadatait (cím / azonosító, teljes fűtött alapterület `m²`, belmagasság `m`), majd mentsd el.

2. Hozd létre a helyiségeket (`Nappali`, `Hálószoba`, `Gyerekszoba`, stb.) a hozzájuk tartozó alapterülettel.

3. A **Hővisszatartás** és **Épületgépészet** füleken felvett elemeket ezután helyiségenként tudod darabszámmal hozzárendelni.

### 3. Hővisszatartás: szigetelés és nyílászárók (**Beállítások → Hővisszatartás** fül)

1. **Falazat, Födém & Aljzat szigetelés:** add meg a fő falazat anyagát és vastagságát, a homlokzati szigetelés típusát és vastagságát, a födém szerkezetét és szigetelését, valamint a lábazati és padló alatti szigetelés vastagságát. A felület élő előnézetben becsült `U`-értékeket mutat a megadott adatok alapján.

2. **Nyílászárók:** rögzítsd a különböző ablak- és ajtótípusokat (méret, keretanyag, üvegezés rétegszáma, gáz/bevonat), majd oszd ki őket a helyiségekre.

### 4. Épületgépészet (**Beállítások → Épületgépészet** fül)

1. **Hőleadók:** vedd fel a radiátorokat, fancoilokat, padló- vagy falfűtési köröket névleges teljesítménnyel (`kW`) és jellemzőkkel.

2. **Hőtermelők:** rögzítsd a hőtermelőket (kazánok, hőszivattyúk, klímák, elektromos fűtések), megadva a hatáskört (helyiséghez kötött vagy központi), a teljesítményt és ahol releváns, a `SCOP` értéket vagy a hatásfokot (`%`).

3. **Egyéb HVAC komponensek:** add meg a hidraulikai és gépészeti elemeket (pl. puffertartály térfogata literben, osztó-gyűjtő körök és térfogatáramok `L/perc`, hőcserélők, keringető szivattyúk).

### 5. Napenergia és akkumulátor (**Beállítások → Napenergia & Akkumulátor** fül)

1. Add meg a napelemes rendszer adatait (`kWp`, dőlésszög, sztringek száma).

2. Állítsd be az inverter névleges teljesítményét, fázisszámát és üzemmódját.

3. Ha van akkumulátoros energiatároló, rögzítsd a kapacitását (`kWh`), feszültségrendszerét, a minimális `SoC` küszöböt és az egészségi állapotot (`SoH`).

### 6. Adatbázis és naplók karbantartása (**Rendszerbeállítások** fül)

* **Adatbázis műveletek:** itt tudod szinkronizálni az adatbázis sémáját a `data/schema.json` alapján, biztonsági mentést készíteni (`data/backups/`), vagy `VACUUM` művelettel karbantartani az SQLite fájlt.

* **Terminál és Hibanapló:** gyors parancsok futtatására és a `data/system.log` tartalmának szűrésére szolgál (hibák, figyelmeztetések, források).

## Adatvédelem, biztonság és repó-tisztaság

A repó szándékosan **szűz állapotban** van tartva:

* Nem tartalmaz valódi Home Assistant Long-Lived Access Tokeneket, belső hálózati IP-címeket, személyes adatokat vagy saját futásidejű mérési adatbázist.

* A `.gitignore` kizárja többek között a `venv/` / `.venv/` könyvtárakat, a `__pycache__/` és `*.pyc` fájlokat, a `data/*.db*` adatbázisfájlokat, a `data/*.log` naplókat, a `data/backups/` mentéseket, a generált `*.pdf` riportokat és a helyi `.env` fájlokat.

Ha egy meglévő éles példányról készítesz frissítést a GitHubos repóba, mindig külön, tiszta munkamásolaton dolgozz, és a commit előtt ellenőrizd a `git status` kimenetét, hogy semmilyen érzékeny vagy futásidejű fájl ne kerüljön be.
