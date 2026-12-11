# LuckyBite – Fangbuch

Web-App fürs Angeln: Session starten mit GPS, Fänge per Sprache melden, Live-Wetter automatisch, Karte mit allen Spots, Auswertung und Excel-Export. Läuft auf dem Android-Handy wie eine App (auch offline am Wasser) und gleicht die Daten über Supabase mit allen Geräten ab.

## Was die App macht

- **Session starten:** Holt den Standort, erkennt bekannte Spots (bis 30 m Abstand) oder legt einen neuen an und speichert das Wetter beim Start.
- **Fang oder Biss melden:** Sprechen oder tippen, „Felder ausfüllen“ erkennt Fischart, Länge, Köder, Größe, Gewicht, Setup, Tempo, Wassertemperatur und Verbleib. Beim Speichern kommen Standort, Wetter (Luft, Luftdruck mit Tendenz über 3 h und 24 h, Wind, Böen, Bewölkung, Niederschlag), Sonnenuntergang, Lichtphase und Mond dazu.
- **Offline:** Ohne Netz wird alles auf dem Handy gespeichert. Sobald wieder Netz da ist, werden die Einträge hochgeladen und das fehlende Wetter wird nachgetragen.
- **Karte:** OpenStreetMap mit allen Spots, Punktgröße = Anzahl Fische, Farbe = Durchschnittslänge, Filter nach Land und Fischart.
- **Planung (Karte):** Lange auf die Karte drücken oder „+ Stelle planen“ → Stelle markieren, an der du angeln willst. Gewässername und Land kommen automatisch aus OpenStreetMap. Pro Stelle trägst du die Erlaubnis ein (mit VISpas erlaubt, nicht mit VISpas, eigene Karte, verboten, ungeprüft), die Raute auf der Karte zeigt die Farbe. Erlaubnisse aus einem Vorjahr werden als „neu prüfen“ markiert.
- **VISpas-Gewässer (NL):** Ebene „VISpas-Gewässer“ färbt ab Zoomstufe 12 jedes Listen-Gewässer grün (mit VISpas erlaubt) oder orange gestrichelt (nicht mit VISpas). Antippen zeigt Nachtangeln, Kleine VISpas, 3. Rute und Übernachten. Beim Planen einer Stelle in NL prüft die App den Punkt automatisch (40 m Umkreis), schlägt den Erlaubnis-Status vor und sagt, ob sich zum 1. Januar etwas ändert. Datenquelle sind die öffentlich abrufbaren Kartendaten hinter dem VISplanner von Sportvisserij Nederland (ArcGIS). Das ist keine offizielle Schnittstelle und kann sich ändern; verbindlich bleibt der VISplanner.
- **Recherche-Spots NL:** Ebene mit 27 Uferstellen für Barsch, Hecht und Zander aus Visblad-Artikeln, Foren und Fang-Apps (`spots-nl.js`), jeweils mit Tipp, Quellen und VISpas-Status. „Als Stelle planen“ übernimmt einen Spot in deine Planung.
- **Abgelegene Spots NL:** Ebene mit 35 Stellen (`spots-nl-abgelegen.js`): Hecht-Watzonen in Haringvliet und Hollandsch Diep (W), Brücken, Pfeiler und Hafenköpfe (B) und abgelegene Polder (P). Dazu die Ebene „Sperrzonen Natura 2000“ mit den ungefähr eingezeichneten Gebieten, die nicht betreten werden dürfen (auch nicht watend). Der VISpas-Status wird beim Planen einer Stelle automatisch geprüft.
- **Luftdruck-Ampel (Karte → „Luftdruck“):** Färbt den sichtbaren Kartenausschnitt nach der Luftdruck-Vorhersage von Open-Meteo, egal ob Niederlande, Deutschland oder anderswo. Beim Verschieben oder Zoomen lädt die App ein passendes Raster nach (ca. 6–220 km, höchstens 240 Punkte, 3 Stunden zwischengespeichert). Zeitraum 24 h, 3, 5 oder 7 Tage. „Stabilität“: grün ruhig, rot wechselhaft. „Zander“, „Hecht“, „Barsch“: grün günstig, rot ungünstig nach Faustregeln je Art. „Beste Art“: färbt Gebiete in der Farbe der günstigen Art (Barsch orange, Zander magenta, Hecht grün) oder einer Mischfarbe für zwei oder drei Arten. Antippen zeigt den Ort mit Druckverlauf als Grafik und Tageswerten. Dazu Infotexte mit Belegen und deine eigenen Fänge nach Drucktendenz.
- **Auswertung:** Kennzahlen (Fische pro Stunde, Landequote) und Tabellen nach Lichtphase, Setup, Köder, Farbe, Montage, Tempo, Luftdruck-Tendenz, Mondphase, Abschnitt und Monat.
- **Fangbuch:** Alle Einträge, zum Bearbeiten antippen, Excel-Export.

Wetterdaten: [Open-Meteo](https://open-meteo.com) (kostenlos, ohne Schlüssel, für private Nutzung). Karte: © OpenStreetMap-Mitwirkende.

## Einrichtung

### 1. Supabase (Datenbank und Anmeldung)

1. Auf [supabase.com](https://supabase.com) ein kostenloses Konto anlegen und **New project** wählen. Region: **Central EU (Frankfurt)**. Das Datenbank-Passwort brauchst du für die App nicht.
2. Links **SQL Editor** → **New query** → den Inhalt von `supabase/schema.sql` einfügen → **Run**. Bestehendes Projekt: nur `supabase/update-planung.sql` einmal ausführen, damit die geplanten Stellen synchronisiert werden.
3. **Authentication → URL Configuration:** Bei **Site URL** die Adresse der App eintragen, z. B. `https://hirschhille-dot.github.io/fangbuch/`.
4. **Project Settings → API:** die **Project URL** und den **Publishable key** (`sb_publishable_…`) kopieren und in `config.js` eintragen. Der Publishable key darf öffentlich sein, den Secret key niemals eintragen, die Datenbankregeln lassen nur dich an deine Daten.

### 2. GitHub Pages (Hosting)

1. Im Repository **Settings → Pages** öffnen.
2. Bei **Source** „Deploy from a branch“, Branch **main**, Ordner **/ (root)** wählen und speichern.
3. Nach 1–2 Minuten ist die App unter `https://hirschhille-dot.github.io/fangbuch/` erreichbar.

### 3. Auf dem Android-Handy

1. Die Adresse in **Chrome** öffnen.
2. Menü (drei Punkte) → **App installieren** bzw. **Zum Startbildschirm hinzufügen**.
3. App öffnen → **Konto** → **Konto anlegen** → Bestätigungslink in der E-Mail öffnen → anmelden.
4. **Konto → Fänge aus Datei importieren** und die Datei `Fangbuch_Startdaten.json` wählen (bekommst du von Claude, sie liegt bewusst **nicht** im öffentlichen Repo). Das Wetter wird danach automatisch nachgetragen.
5. Beim ersten Start einer Session Standort erlauben, beim ersten Sprechen das Mikrofon.

## Dateien

| Datei | Inhalt |
|---|---|
| `index.html`, `style.css` | Oberfläche |
| `core.js` | Sonne/Mond, Sprach-Parser, Wetterabruf, Statistik |
| `app.js` | Speicher, Sync, GPS, Karte, Auswertung, Export |
| `config.js` | Supabase-Zugang |
| `druck.js` | Luftdruck-Ampel: Druckvorhersage, Bewertung je Fischart, Kartenebene |
| `spots-nl.js` | Recherche-Spots Niederlande mit Quellen und VISpas-Status |
| `sw.js`, `manifest.webmanifest`, `icons/` | Installierbare App, offline nutzbar |
| `supabase/schema.sql` | Tabellen und Zugriffsregeln |
| `supabase/update-planung.sql` | Nachrüsten der Tabelle für geplante Stellen |

## Datenschutz

Das Repository ist öffentlich, damit GitHub Pages kostenlos läuft. Deshalb liegen hier **keine** Fangdaten oder GPS-Spots. Die Daten liegen nur in Supabase (geschützt durch Anmeldung und Row Level Security) und auf deinem Handy.
