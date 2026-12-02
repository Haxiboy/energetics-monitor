# Energetics Monitor (`v0.1.2`)

Home Assistant alapú épületenergetikai, fűtés-, puffer- és hőveszteség-elemző rendszer. Python **FastAPI** backendből, **SQLite** (`data/energy_analytics.db`) adattárból, natív **C++** elemzőmotorból (`engine/`), **Core Engine** feldolgozómodulokból (`core_engine/`) és böngészős **Web UI** felületből (`web_ui/`) épül fel.

---

## Főbb funkciók

* **Épület- és hőveszteség-modell:** helyiségenkénti és épületszintű hőveszteség-számítás, puffer- és fűtési körök állapota, valamint Dashboard, Elemzés, Megtérülés, Diagramok, HA Entitások, Beállítások és Rendszerbeállítások nézetek.
* **Bővített nyílászáró- és szellőzés-modell:**
  * Garázsajtók (`garage_door`) 4 altípussal (*tömörfa*, *hőszigetelt fa 40–45 mm PU/EPS*, *hőszigetelt kétszárnyú fa*, *vastagított fa 60+ mm*) és méretfüggő, peremveszteséggel korrigált $U$-értékkel.
  * Keretanyagok (`PVC + Alumínium`, `Fa-Alumínium`) és üveg nélküli (`glazing_layers = 0`) kivitel támogatása.
  * Egyedi üvegméret (szélesség × magasság / $\text{m}^2$) felületarányos $U$-számítással és élő előnézettel.
  * Dupla nyílászárók (külső + belső falsík) soros hőellenállással (*zárt* vagy *enyhén szellőző* légrés) a nyílásfelület duplázása nélkül.
  * Utólagos nyílászáró-szerkesztés (`✏️`) és nyitásérzékelők (`door_contact`) párosítása ajtókra, garázsajtókra és ablakokra szellőztetési hőveszteség-növekménnyel.
* **Elektromos fűtések és befújók fokozat-követése:**
  * Aktív hőigény-felismerés `hvac_action` nélküli termosztátoknál (`heat_cool`, `heat`, `auto` módban, ha a mért hőmérséklet a célhőmérséklet alatt van).
  * `electric_heater_level` szerepkör (`select.*`, `input_select.*`, `number.*`, `input_number.*`) és fokozat-profil (`1. / 2. / 3. fokozat W` + manuális tartalék).
  * Automatikus prioritási sorrend: **1. HA wattmérő → 2. Élő fokozat-segédentitás → 3. Manuális W → 4. Névleges teljesítmény (100%)**.
* **GitHub Release önfrissítő és oldalsáv verziókártya:**
  * Szerveroldali 15 perces gyorsítótáras ellenőrzés a `karolyia79/energetics-monitor` repó kiadásaira (`GET /api/system/update/check`).
  * Kétállapotú, skin-kompatibilis oldalsáv-kártya (`ha_layout.js`): zöld állapot új release esetén (ugrás a **Rendszerbeállítások → Frissítés** fülre), sárga állapot naprakész rendszernél a verzióval és kiadási dátummal, kattintásra pedig formázott Markdown kiadási jegyzet felugró ablakkal.
  * Git nélküli telepítés (`POST /api/system/update/apply`): automatikus SQLite biztonsági mentés (`data/backups/pre_update_*.db`), archívum-kicsomagolás a védett fájlok/mappák megőrzésével, `VERSION` frissítés, `requirements.txt` változás esetén `pip` frissítés, sémaszinkronizálás (`schema.json`) és `systemd` újraindítás.

---

## Projektstruktúra

```text
energetics-monitor/
├── VERSION                        # Aktuális telepített verzió (pl. v0.1.2)
├── requirements.txt               # Python függőségek
├── core_engine/                   # Háttérmintavételezés, HA feldolgozás, fűtésfizika, kalibrálás
├── engine/                        # C++ komponensek (pl. db_migrator.hpp, logger.hpp)
├── data/
│   ├── schema.json                # SQLite sémadefiníció
│   ├── energy_analytics.db        # SQLite adatbázis (a .gitignore-ban védve)
│   └── backups/                   # Automatikus és kézi mentések (a .gitignore-ban védve)
└── web_ui/
    ├── app.py                     # FastAPI alkalmazás és route-ok
    ├── db_migrator.py             # Sémaszinkronizálás a schema.json alapján
    ├── system_update_routes.py    # GitHub Release ellenőrzés és önfrissítés
    ├── dashboard/                 # Dashboard, fűtés, helyiségek, napelem, diagramok, elemzés, ROI, PDF
    └── static/                    # HTML, CSS, JS (beleértve ha_layout.js-t)
```

---

## Telepítés Linuxon (`systemd` szolgáltatásként)

### 1. Rendszerfüggőségek és projekt elhelyezése

```bash
sudo apt update
sudo apt install -y python3 python3-pip python3-venv build-essential curl
mkdir -p ~/energy-analyzer
cd ~/energy-analyzer
```

Másold be a projekt fájljait a `~/energy-analyzer` könyvtárba, és állítsd be a kiindulási `VERSION` fájlt:

```bash
echo "v0.1.2" > ~/energy-analyzer/VERSION
```

### 2. Python virtuális környezet és csomagok

```bash
cd ~/energy-analyzer
python3 -m venv venv
source venv/bin/activate
pip install --upgrade pip
pip install -r requirements.txt
```

### 3. `systemd` szolgáltatás létrehozása és indítása

Hozd létre az `/etc/systemd/system/energetics-monitor.service` fájlt (a `Restart=always` és `RestartSec=5` beállítások teszik lehetővé a frissítés utáni tiszta újraindulást):

```ini
[Unit]
Description=Energetics Monitor FastAPI Service
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
User=karolyia
WorkingDirectory=/home/karolyia/energy-analyzer
Environment=PATH=/home/karolyia/energy-analyzer/venv/bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin
ExecStart=/home/karolyia/energy-analyzer/venv/bin/uvicorn web_ui.app:app --host 0.0.0.0 --port 8080
Restart=always
RestartSec=5

[Install]
WantedBy=multi-user.target
```

Engedélyezd és indítsd el a szolgáltatást:

```bash
sudo systemctl daemon-reload
sudo systemctl enable --now energetics-monitor.service
systemctl is-active energetics-monitor.service
```

A felület ezután a `http://<szerver-ip>:8080` címen érhető el.

---

## Első beállítás és üzemeltetés

1. **Home Assistant kapcsolat:** nyisd meg a webes felületet, és a **HA Entitások** / **Beállítások** nézetekben add meg a Home Assistant elérhetőségét és hozzáférési tokenjét, majd rendeld hozzá a hőmérséklet-, fogyasztás-, nyitásérzékelő (`door_contact`) és fokozat-segéd (`electric_heater_level`) entitásokat.
2. **Helyiségek és nyílászárók:** hozd létre a helyiségeket, rögzítsd a nyílászárókat (beleértve a garázsajtókat, egyedi üvegméretet és dupla nyílászárókat), és párosítsd a nyitásérzékelőket.
3. **Elektromos fűtések:** a **Dashboard → Fűtés → Klímák & Elektromos beállítása** ablakban állítsd be a fokozat-segédentitást, a fokozatteljesítményeket (`1. / 2. / 3. fokozat W`) és a tartalék értékeket.
4. **Frissítések kezelése:**
   * A **Rendszerbeállítások → Frissítés** fülön kézzel is indítható ellenőrzés (`?force=1`) és egykattintásos frissítés.
   * Frissítés előtt a rendszer SQLite mentést készít a `data/backups/pre_update_*.db` fájlba, miközben megőrzi az adatbázist, a mentéseket, a naplókat és a `venv` környezetet.
   * Böngészőben statikus `.js` / `.css` változás után nyomj **`Ctrl + F5`**-öt a gyorsítótár frissítéséhez.

---

## Fejlesztői munkafolyamat és kiadás (Windows → GitHub)

A fejlesztés és kiadás a Windows munkaállomásról történik a `karolyia79/energetics-monitor` GitHub repóba:

1. Ügyelj arra, hogy a `.gitignore` védje a `data/energy_analytics.db*`, `data/backups/`, `data/system.log`, `venv/`, `.venv/`, `__pycache__/` és `*.pyc` elemeket.
2. Frissítsd a `VERSION` fájlt (UTF-8 BOM nélkül, pl. `v0.1.2`), kommitold a módosításokat, hozz létre annotált taget, majd töltsd fel a `main` ágat és a taget:

```powershell
cd C:\UTILS\energy-analyzer
$utf8NoBom = New-Object System.Text.UTF8Encoding($false)
[System.IO.File]::WriteAllText("$PWD\VERSION", "v0.1.2`n", $utf8NoBom)
git status
git add -A
git commit -m "v0.1.2: kiadás"
git tag -a v0.1.2 -m "v0.1.2"
git push origin main
git push origin v0.1.2
```

3. A GitHub **Releases** oldalán publikáld a `v0.1.2` taghez tartozó kiadást a kiadási jegyzettel.
