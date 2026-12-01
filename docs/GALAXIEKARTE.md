# Galaxiekarte: Konzept

Stand 01.12.2026 · Konzept vom 29.11.2026 (zweite Fassung), alle Fragen entschieden (Abschnitt 11). **Phase 1 (G1–G4) ist umgesetzt**, siehe Abschnitt 12. Die Skizze [galaxy/galaxiekarte-entwurf.svg](galaxy/galaxiekarte-entwurf.svg) (PNG daneben) zeigt Ringe, Bereiche, Sektoren und die organischen Routen. Planetenpositionen und Routen hat ein Seed erzeugt. Die Namen der Bereiche, Sektoren und Planeten gelten (Entscheidung 8).

![Entwurf der Galaxiekarte](galaxy/galaxiekarte-entwurf.png)

## 1. Ausgangslage

| Element | Heute | Problem |
| --- | --- | --- |
| Auswahl | `PLANET_REGISTRY` hat fünf Einträge: `dev-ault` (Operation Bodenbruch) sowie `green-plains`, `desert`, `ice` und `forest` aus `WORLD_PROFILES`. Die Missionskonsole zeigt sie als Dropdown. | Die vier „Planeten“ sind eigentlich Biome. |
| Identität | Der Weltgenerator verwendet die Planet-ID als Biomschlüssel (`generateWorld(planetId)`, `planetId === ICE_ID` in `WorldGenerator`, `ImpactSurfaces`, `PlanetSurfaces` und rund 20 Stellen im Client). | Ein Planet mit eigenem Namen kann so nicht auf ein Biom verweisen. |
| Strategie | Es gibt keine. Die Wahl des Planeten entscheidet nur über das Aussehen. | Kein Bild davon, wo der Krieg steht. |
| Hologramm | `CarrierHologram` projiziert über dem Missionstisch einen Globus mit prozeduraler Textur. | Hier lässt sich die Galaxie gut darstellen. |

## 2. Die Seiten

| Seite | Vertreten durch | Auf der Karte |
| --- | --- | --- |
| **THE CONTINUANCE** (der Fortbestand) | die **CONTINUANCE ARMED FORCES**. Ihre Spezialkräfte sind die **Freefall Operator**. | Blau. Eigene Planeten tragen den Status „Continuance“. Die Karte ist die Lagekarte der Continuance Armed Forces. |
| **Der Schwarm** | die Kasten aus [FACTIONS](FACTIONS.md) | Rot, mit Kriechgeflecht über den Sektoren |
| Spätere Fraktionen | – | Bereiche B–D sind für sie vorgesehen. Bis dahin sind sie ruhiges Hinterland. |

## 3. Leitlinien

1. **Die Karte zeigt den Krieg.** Man sieht, wo der Schwarm steht. Zu Beginn ist der Krieg statisch. Fortschritt kommt erst in einer späteren Phase.
2. **Biom ist nicht Planet.** Ein Biom ist ein Baukasten (Gelände, Atmosphäre, Klang, Requisiten). Ein Planet bekommt ein Biom erst dann, wenn er spielbar wird. Zum Start haben nur vier Planeten ein Biom, je einer pro Biomart.
3. **Routen sind Nachschublinien, und zwar organisch.** Es gibt Knotenpunkte, Umwege, Abkürzungen und einzelne Sackgassen. Meist führen mehrere Wege zum Ziel.
4. **Ein gemeinsamer Krieg.** Alle Trupps auf dem Server spielen auf derselben Karte.
5. **Jede Schwierigkeit überall.** Der Trupp wählt die Schwierigkeit auf jedem Planeten frei, alle sieben Stufen. Die Karte schränkt sie nie ein.
6. **Stabil anlegen.** Planeten-, Sektor- und Routen-IDs stehen von Anfang an fest und werden nie umbenannt.
7. **Lesbar in drei Zoomstufen:** Galaxie, Sektor, Planet.

## 4. Aufbau der Karte

**Umfang: 128 Planeten** um Dev' Ault, aufgeteilt in 4 Bereiche und 24 Sektoren.

### 4.1 Zentrum: Dev' Ault

- Dev' Ault liegt in der Mitte der Karte. **Später** wird es die zentrale Hauptwelt der Continuance.
- **Vorerst bleibt Dev' Ault wie heute mit Operation Bodenbruch wählbar.** Auf der Karte ist es als Einsatz markiert. Golden Traces und Benchmarks, die auf Bodenbruch beruhen, ändern sich nicht.
- Acht **Kernrouten** führen zu je zwei Planeten des Kernrings in jedem Bereich.

### 4.2 Vier Ringe

Die Planeten liegen in vier Ringen um Dev' Ault. Winkel und Radien streuen deutlich, damit die Ringe nicht wie ein Raster wirken.

| Ring | Name | Radius (normiert) | Planeten | Je Bereich | Rolle |
| --- | --- | ---: | ---: | ---: | --- |
| I | Kernring | 0,30 | 16 | 4 | Kernwelten der Continuance |
| II | Innerer Ring | 0,50 | 32 | 8 | Versorgungswelten, Rückgrat der Front |
| III | Mittelring | 0,72 | 40 | 10 | **Front.** Hier liegen die vier wählbaren Planeten. |
| IV | Randring | 0,92 | 40 | 10 | Randwelten. Im Schwarmgebiet vom Schwarm gehalten. |
| | | | **128** | **32** | |

### 4.3 Vier Bereiche

Die Galaxie ist in vier Viertel zu je 90° geteilt. Jeder Bereich reicht vom Kernring bis zum Rand.

| ID | Name | Lage | Zustand | Rolle |
| --- | --- | --- | --- | --- |
| **A** | **Vesperweite** | Ost | **Schwarmgebiet.** Ring I und II Continuance, Ring III und IV Schwarm, vier Planeten umkämpft. | Einziger Kriegsschauplatz |
| B | Harrow-Kette | Süd | Continuance, kein Feindkontakt | Ruhiges Hinterland, später für eine weitere Fraktion vorgesehen |
| C | Solmund-Grenze | West | wie B | wie B |
| D | Ostra-Tiefe | Nord | wie B | wie B |

Die Bereiche B–D sind auf der Karte sichtbar, aber nicht wählbar. Zwischen zwei Bereichen gibt es nur zwei **Grenzrouten**, eine innen (Ring II) und eine außen (Ring IV). Ein Bereich ist damit fast abgeschlossen. Über die Grenzrouten kann sich der Schwarm später in andere Bereiche ausbreiten, und dort kann später eine neue Fraktion auftauchen.

### 4.4 Sektoren

Jeder Bereich besteht aus zwei Keilen zu je 45° und jeder Keil aus drei Bändern. Das ergibt **6 Sektoren je Bereich und 24 insgesamt**.

| Band | Ringe | Planeten je Sektor | Kürzel |
| --- | --- | ---: | --- |
| Kern | I + II | 6 | K |
| Mitte | III | 5 | M |
| Rand | IV | 5 | R |

Ein Sektorkürzel setzt sich aus Bereich, Keil und Band zusammen, zum Beispiel `A1M` = Vesperweite, Keil 1, Mitte.

| Bereich | Kern 1 | Kern 2 | Mitte 1 | Mitte 2 | Rand 1 | Rand 2 |
| --- | --- | --- | --- | --- | --- | --- |
| A Vesperweite | A1K Aldric | A2K Brem | **A1M Kessel von Orun** | **A2M Saumfeld** | A1R Narbenrand | A2R Wucherschlund |
| B Harrow-Kette | B1K Lysander | B2K Meridia | B1M Kordon | B2M Pallas | B1R Ferrum | B2R Nachtsee |
| C Solmund-Grenze | C1K Solmund | C2K Arvel | C1M Kaltwasser | C2M Glutsaum | C1R Weißer Gürtel | C2R Stille Weite |
| D Ostra-Tiefe | D1K Ostra | D2K Vigil | D1M Thalassa | D2M Kronfeld | D1R Tiefrand | D2R Dunkelhof |

Sektoren gliedern die Karte und tragen Namen. Später können sie einen gemeinsamen Zustand haben, zum Beispiel einen Sektormodifikator oder den Status „Sektor befreit“. Ein Biom haben Sektoren nicht.

### 4.5 Routen: organisches Netz

Die erste Fassung verband jeden Planeten stur mit dem nächsten Planeten auf dem Ring weiter innen. Jetzt erzeugt ein Generator ein **organisches, kreuzungsfreies Netz**. Er läuft einmal und schlägt das Netz vor. Danach wird es von Hand nachbearbeitet und eingefroren. Im laufenden Spiel wird nichts generiert.

**Verfahren:**

1. **Kandidaten.** Alle Planetenpaare im selben Bereich, die höchstens etwa 1,4 Ringabstände auseinanderliegen. Jedes Paar bekommt ein Gewicht aus Länge × Zufallsfaktor (0,7–1,3).
2. **Aufbauen.** Die Kandidaten werden nach Gewicht sortiert und der Reihe nach aufgenommen, wenn die Route keine andere kreuzt, an keinem dritten Planeten knapp vorbeiführt, den Bereich um Dev' Ault freilässt und keiner der beiden Planeten schon 5 Routen hat. Durch den Zufallsfaktor gewinnt nicht immer die kürzeste Verbindung. So entstehen schräge Routen, Abkürzungen und Umwege.
3. **Ausdünnen.** In zufälliger Reihenfolge werden Routen wieder entfernt, solange der Bereich zusammenhängend bleibt. Höchstens 7 Planeten dürfen dabei zur Sackgasse werden. Ziel sind durchschnittlich 3,4 Routen je Planet.
4. **Grenz- und Kernrouten** kommen zum Schluss dazu: je Grenze die kürzeste kreuzungsfreie Verbindung auf Ring II und auf Ring IV, dazu die 8 Kernrouten.

**Ergebnis des Entwurfs (Seed 42):** 215 Routen plus 8 Kernrouten.

| Merkmal | Wert |
| --- | --- |
| Routen je Planet | 1: 5 · 2: 19 · 3: 50 · 4: 33 · 5: 21 Planeten (Ø 3,4) |
| Entlang eines Rings | 109 |
| Schräg zwischen zwei Ringen | 106 |
| Über Sektorgrenzen hinweg | 105 |
| Grenzrouten zwischen Bereichen | 8 |

Das Netz bildet von selbst **Knotenpunkte** (Planeten mit 5 Routen), **Sackgassen** und **Schleifen**. Fast jedes Ziel ist auf mehreren Wegen erreichbar. Fällt ein Planet, gibt es meist einen Umweg. Fernrouten, die einen Ring überspringen, gibt es nicht (Entscheidung 10).

**Spielregeln für Routen** (ab Phase 2, wenn der Krieg sich bewegt):

- **Angreifbar** ist ein Schwarmplanet, der über mindestens eine Route mit einem Planeten der Continuance verbunden ist.
- **Bedroht** ist ein Planet der Continuance, der über eine Route an Schwarmgebiet grenzt.
- **Abgeschnitten** ist ein Schwarmplanet ohne Route zu anderem Schwarmgebiet. Ein solcher Planet lässt sich leichter befreien.

## 5. Die vier wählbaren Planeten

Die vier Planeten liegen auf dem Mittelring der Vesperweite, je zwei in jedem Sektor des Mittelbands. Jeder hat mindestens eine Route zur Continuance und mindestens eine zum Schwarm. Damit ist die Front von Anfang an zu sehen.

| Planet | Biom | Profil | Sektor | Atmosphäre | Routen (Entwurf) | Kurzbeschreibung |
| --- | --- | --- | --- | --- | --- | --- |
| **Orun Prime** | Grüne Ebene | `green-plains` | A1M Kessel von Orun | `green-plains.daylight.v2` | 1 Continuance, 3 Schwarm | Agrarwelt, Kornkammer der Vesperweite |
| **Kessa Dun** | Wüste | `desert` | A1M Kessel von Orun | `desert.three-suns.v3` | 2 Continuance, 2 Schwarm | Bergbauwelt unter drei Sonnen |
| **Frostwacht** | Eiswelt | `ice` | A2M Saumfeld | `ice.small-sun.v3` | 2 Continuance, 3 Schwarm | Horchposten der Continuance Armed Forces |
| **Hainmark** | Wald | `forest` | A2M Saumfeld | `forest.filtered-day.v2` | 1 Continuance, 2 Schwarm | Forschungswelt, hier tauchten die ersten Schwarmproben auf |

Dazu kommt **Dev' Ault** mit Operation Bodenbruch. Insgesamt sind zum Start also fünf Einsätze wählbar, jeder auf allen sieben Schwierigkeitsstufen.

## 6. Planeten

### 6.1 Datensatz

| Feld | Beispiel | Bemerkung |
| --- | --- | --- |
| `id` | `planet.orun-prime` | Stabil, wird nie umbenannt |
| `displayName` | Orun Prime | |
| `sectorId` | `A1M` | Bereich und Band ergeben sich aus dem Sektor. |
| `ring` | 3 | |
| `position` | `{ angle: 12.4, radius: 0.71 }` | Polarkoordinaten, normiert |
| `biome` | `green-plains` | **Optional.** Nur spielbare Planeten haben ein Biom. Bei allen anderen ist es „nicht festgelegt“. |
| `control` | `swarm` \| `continuance` \| `contested` | Startzustand der statischen Karte |
| `mission` | optional | Feste Mission (nur Dev' Ault: Bodenbruch). Sonst prozedurale Aufträge aus dem Biom. |
| `lore` | ein Satz | Für die Planetkarte |

Routen stehen in einem eigenen Register (`[planetA, planetB]`, symmetrisch) und nicht doppelt bei beiden Planeten.

### 6.2 Biom und Planet trennen

`WORLD_PROFILES` bleiben **Biomprofile**. Ein Planet verweist mit `biome` auf eines davon. Zum Start gibt es pro Biom genau einen Planeten. Deshalb reicht vorerst eine Zuordnung von Planet zu Biom, und Planetvarianten werden noch nicht gebraucht.

**Technische Folge:** Heute vergleichen rund 20 Stellen die Planet-ID mit einer Biom-ID. Die Weltidentität (`WorldPlan.identity`) bekommt deshalb ein eigenes Feld `biome`, und diese Vergleiche prüfen künftig das Biom. Die Planet-ID ist dann die Galaxie-ID (`planet.orun-prime`). Der Einsatz-Seed mischt die Planet-ID schon heute mit hinein ([Seeds und Versionen](MISSION_SEEDING_AND_VERSIONING.md)). Ältere Einträge der Dienstakte mit `green-plains` und ähnlichen IDs zeigt eine kleine Aliastabelle weiter lesbar an.

**Später:** Wenn weitere Planeten spielbar werden und sich ein Biom teilen, bekommt jeder eine **Variante**. Die Variante verschiebt die Biomparameter innerhalb freigegebener Grenzen: Relief und Steigung um ±15 %, Felsen und Vegetation, eines von zwei bis drei Atmosphärenpresets, Wettertabelle und Auswahl der Landmarken. Die [Planet Art Bible](PLANET_ART_BIBLE.md) gilt dabei weiter.

## 7. Kriegsverlauf

Alle Trupps auf dem Server teilen sich **einen gemeinsamen Krieg**.

| Phase | Inhalt |
| --- | --- |
| **1 – Statischer Krieg** (Start) | Die Karte ersetzt das Dropdown. Kontrollzustände sind fest in den Daten hinterlegt. Wählbar sind die vier umkämpften Planeten und Dev' Ault. Einsätze verändern die Karte nicht. Es gibt keinen Serverzustand und keine Datenbanktabelle. |
| 2 – Befreiung (später) | Umkämpfte Planeten bekommen einen gemeinsamen Befreiungsgrad. Erfolgreiche Einsätze aller Trupps erhöhen ihn. Bei 100 % geht der Planet an die Continuance, und angrenzende Schwarmplaneten werden umkämpft und bekommen dann ihr Biom. |
| 3 – Gegenzug des Schwarms (später) | Der Schwarm erholt sich mit der Zeit und greift bedrohte Planeten an. Daraus werden Verteidigungseinsätze. |

Tempo und Zahlen für Phase 2 und 3 werden erst festgelegt, wenn diese Phasen anstehen.

### 7.1 Kontrollzustände

| Zustand | Darstellung | Wählbar in Phase 1 |
| --- | --- | --- |
| Continuance | blauer Rand, dunkle Füllung | nein |
| Umkämpft | goldener Ring, Füllung in Biomfarbe | **ja** |
| Schwarm | roter Rand, Kriechgeflecht über dem Sektor | nein |
| Hinterland | gedimmt (Bereiche B–D) | nein |
| Dev' Ault | goldener Doppelring im Zentrum | **ja** (Bodenbruch) |

## 8. Missionsauswahl und Darstellung

### 8.1 Ablauf am Missionstisch

Galaxie → Sektor → Planet → Auftrag → Schwierigkeit (frei, Stufe 1–7) → Bestätigen. Der Server prüft wie bisher Planet, Auftrag, Schwierigkeit, Host-Rolle, Reichweite und Phase. Neu kommt hinzu, dass der Planet laut Karte wählbar sein muss.

### 8.2 Zoomstufen

| Stufe | Inhalt |
| --- | --- |
| Galaxie | Dev' Ault, Ringe, Bereichsgrenzen, Routen, Planeten mit Kontrollrand, Kriechgeflecht über Schwarmsektoren, Bereichsnamen |
| Sektor | Planetennamen und Routen mit Status |
| Planet | **Planetkarte:** Name, Sektor, Kontrolle, Biom (Symbol und Name; „nicht erkundet“, wenn keines festgelegt ist), Atmosphäre, verfügbare Aufträge, Lorezeile |

Die Farbe ist nie das einzige Merkmal. Jedes Biom hat ein eigenes Symbol (Ähre, Düne, Kristall, Baum), und jeder Kontrollzustand hat eine eigene Randform.

### 8.3 Konsole und Hologramm

- **Konsole (`CarrierConsole`):** eine 2D-Karte wie in der Skizze, mit Verschieben, Zoom und Planetkarte bei Klick. Sie ersetzt das Planeten-Dropdown und trägt den Titel „Lagekarte · Continuance Armed Forces“.
- **Hologramm (`CarrierHologram`):** Über dem Missionstisch schwebt die Galaxie als flache Scheibe mit Ringen und Routen. Ist ein Planet gewählt, zoomt das Hologramm auf ihn, und der heutige Globus erscheint in den Farben seines Bioms.

## 9. Daten und Technik

| Ebene | Ort und Aufgabe |
| --- | --- |
| Statische Daten | `packages/shared/src/galaxy/`: `galaxy.json` (Bereiche, Sektoren, Planeten, Routen, Startkontrolle) und Typen. `PLANET_REGISTRY` wird daraus abgeleitet. |
| Generator | `scripts/galaxy-generate.mjs` erzeugt das Netz einmal nach Abschnitt 4.5. Danach werden die Daten von Hand gepflegt. |
| Tests | IDs eindeutig, Routen symmetrisch und kreuzungsfrei, jeder Bereich zusammenhängend, 1–5 Routen je Planet (Grenzplaneten bis 6), jeder Planet in genau einem Sektor, die vier Startplaneten mit vier verschiedenen Biomen und je einer Route zur Continuance und zum Schwarm. Jeder wählbare Planet lässt alle sieben Schwierigkeitsstufen zu. |
| Kriegsstand | Phase 1: keiner, alles statisch. Ab Phase 2: eine gemeinsame Tabelle in der Account-Datenbank (SQLite, nächste `user_version`) und die Nachricht `galaxy-state` an die Clients. |
| Golden Traces | Bodenbruch bleibt unverändert. Biom-Traces müssen nur neu festgelegt werden, wenn sich durch die neue Planet-ID die Weltidentität ändert. |

## 10. Umsetzungsschritte

| Schritt | Inhalt | Sichtbar |
| --- | --- | --- |
| **G1** ✔ | Biom und Planet trennen (`identity.biome`, Vergleiche umstellen, Aliastabelle für die Dienstakte) | nein |
| **G2** ✔ | Galaxiedaten mit organischem Netz, Generator-Skript, Validierungstests. Die vier Startplaneten ersetzen die vier Biomeinträge, Dev' Ault bleibt mit Bodenbruch. | Namen im Dropdown |
| **G3** ✔ | Galaxiekarte und Planetkarte in der Konsole | ja |
| **G4** ✔ | Galaxie im Hologramm | ja |
| später | Gemeinsamer Kriegsstand und Befreiung (Phase 2), Gegenzug des Schwarms (Phase 3), Planetvarianten und Biome für weitere Planeten, Dev' Ault als Hauptwelt, Fraktionen in B–D | – |

G1–G4 ergeben den statischen Krieg aus Phase 1.

## 11. Entscheidungen und offene Punkte

**Entschieden am 29.11.2026:**

| # | Frage | Entscheidung |
| --- | --- | --- |
| 1 | Anzahl der Planeten | 128 |
| 2 | Bereiche B–D | Für spätere Fraktionen vorgesehen. Bis dahin ruhiges Hinterland. |
| 3 | Dev' Ault | Wird später die zentrale Hauptwelt. Bleibt bis dahin mit Operation Bodenbruch wählbar. |
| 4 | Kriegsstand | Ein gemeinsamer Krieg für alle |
| 5 | Tempo | Zum Start ein rein statischer Krieg. Das Tempo wird später festgelegt. |
| 6 | Eigene Seite | THE CONTINUANCE (der Fortbestand), vertreten durch die CONTINUANCE ARMED FORCES. Deren Spezialkräfte sind die Freefall Operator. |
| 7 | Schwierigkeit | Frei wählbar. Jeder Planet erlaubt jede Stufe. |
| – | Biome | Zum Start bekommen nur die vier Schwarmplaneten ein Biom, je eines pro Biomart. |
| – | Routen | Ein organisches, kreuzungsfreies Netz statt fester Wege nach innen |
| 8 | Namen | Die Namen der Bereiche, Sektoren und Planeten aus diesem Entwurf gelten. |
| 9 | Weitere Biome | Derzeit keine geplant, in ferner Zukunft aber sehr wahrscheinlich. Das Datenmodell bleibt darauf vorbereitet. |
| 10 | Fernrouten | Keine. Das Netz besteht nur aus den generierten Routen sowie den Grenz- und Kernrouten. |

Damit sind alle Fragen geklärt.

## 12. Umsetzung (01.12.2026)

Phase 1 mit den Schritten G1–G4 ist im Spiel. Die Missionskonsole im Carrier öffnet jetzt die Lagekarte statt des Planeten-Dropdowns.

### 12.1 Daten (G2)

| Teil | Ort |
| --- | --- |
| Galaxiedaten | `packages/shared/src/galaxy/galaxy.json`: 4 Bereiche, 24 Sektoren, 129 Einträge (128 Planeten und Dev' Ault), 223 Routen. **Von Hand gepflegt.** |
| Typen und Abfragen | `packages/shared/src/galaxy/galaxy.ts`: `GALAXY`, `GALAXY_PLANETS`, `galaxyNeighbours`, `mapState`, `isSelectablePlanet`, `planetBiome`, `LEGACY_PLANET_ALIASES`, `planetDisplayName` sowie die Phase-2-Regeln `isAttackable`, `isThreatened` und `isCutOff` |
| Generator | `scripts/galaxy-generate.mjs` friert die freigegebene Skizze ein. Er überschreibt `galaxy.json` nur mit `--force`. |
| Auswahl | `PLANET_REGISTRY` wird aus der Karte abgeleitet: Dev' Ault und die vier umkämpften Planeten. Der Server nimmt nur diese Planeten an. |

**Abweichungen und Ergänzungen zum Entwurf:**

- **Netz aus der Skizze.** Der ursprüngliche Seed-42-Generator lag nicht im Repository. Das Skript liest deshalb Positionen, Kontrolle und Routen direkt aus `galaxy/galaxiekarte-entwurf.svg`. Die Kennzahlen stimmen mit Abschnitt 4.5 überein: 215 Routen plus 8 Kernrouten, 8 Grenzrouten, Routen je Planet 5 · 19 · 50 · 33 · 21.
- **Zwei Kernrouten umgelegt.** In der Skizze kreuzten die Kernrouten nach Aldwacht und nach Lysa je eine Route des Kernrings. Damit das Netz wie verlangt kreuzungsfrei ist, führen sie jetzt nach Vesper Primus und nach Harrowmark. Die Skizze zeigt noch die alte Lage.
- **Namen für 124 Planeten.** Der Entwurf benannte nur die vier Startplaneten. Alle übrigen Planeten haben jetzt eigene Namen und eine Lorezeile, die je nach Ring und Kontrolle gewählt ist. Beides lässt sich in `galaxy.json` direkt ändern.
- **IDs.** Planeten heißen `planet.<name>`, zum Beispiel `planet.orun-prime`. Dev' Ault behält `dev-ault` (Leitlinie 6), dadurch bleiben die Golden Traces von Bodenbruch unverändert. Sektoren heißen wie in 4.4, Routen `route.001` bis `route.223`.

### 12.2 Biom und Planet (G1)

- `WorldIdentity.biome` und das neue Feld `WorldDefinition.biome` enthalten die Biomprofil-ID (`green-plains` …). Alle biomabhängigen Tabellen in Client und Server fragen `biome` ab, nie `planetId`. Das frühere Profilfeld `biome` (`temperate-grassland` …) heißt jetzt `environment`.
- Das Wetter hängt am Biom: `planetWeather(biome)`, `WeatherProfile.biome`, `AtmosphereState.biome`.
- `generateWorld` nimmt einen Galaxieplaneten mit Biom an. Für Tests, Benchmarks und Balance-Skripte nimmt es auch eine bloße Biom-ID an (**Biom-Prüfwelt**). Am Missionstisch ist eine Biom-Prüfwelt nicht wählbar. Die Playtest-Skripte übersetzen Biom-IDs über `LEGACY_PLANET_ALIASES`.
- Die Dienstakte zeigt alte Einträge mit `green-plains` und ähnlichen IDs über dieselbe Aliastabelle mit dem neuen Planetennamen an.
- Auf derselben Biomwelt (gleicher Welt-Seed) entsteht dasselbe Gelände, egal ob als Galaxieplanet oder als Prüfwelt. Die Welt-IDs der Prüfwelten haben sich durch das neue Identitätsfeld geändert, die Fixtures sind angepasst. Der Einsatz-Seed mischt die Planet-ID hinein, deshalb erzeugt `planet.orun-prime` andere Ziele als früher `green-plains`.

### 12.3 Konsole (G3)

`apps/client/src/ui/GalaxyMap.tsx` (Karte), `galaxyView.ts` (Geometrie, Biomsymbole, Kriechgeflecht) und `CarrierConsole.tsx` (Planetkarte und Auftragswahl).

- Titel „Lagekarte · Continuance Armed Forces“. Die Karte lässt sich mit gedrückter Maus verschieben und mit Mausrad oder +/− zoomen. Ein Klick auf einen Sektor zoomt in die Sektorstufe. Ein Klick auf einen Planeten öffnet seine Planetkarte. Eine Brotkrumenleiste zeigt Galaxie › Bereich › Sektor › Planet. Die Leiste „Einsätze“ unter der Karte springt direkt zu den fünf wählbaren Einsätzen.
- In der Galaxiestufe sind nur Dev' Ault und die umkämpften Planeten beschriftet. Ab der Sektorstufe tragen alle Planeten ihren Namen, und die Routen sind nach Status gefärbt: sicher, Front, Schwarmgebiet, Grenze, Kern.
- Jeder Kontrollzustand hat eine eigene Randform: Kreis (Continuance), Doppelring mit Biomfüllung (umkämpft), Zackenrand (Schwarm), gestrichelter Kreis (Hinterland), goldener Doppelring (Dev' Ault). Jedes Biom hat sein Symbol: Ähre, Düne, Kristall, Baum.
- Die Planetkarte zeigt Name, Sektor und Bereich, Lorezeile, Kontrolle, Lage, Biom („Nicht erkundet“ ohne Biom), Atmosphäre, Routen und Aufträge sowie eine Lagezeile. Bei wählbaren Planeten stehen darunter für die Einsatzleitung Auftrag, Schwierigkeit (alle sieben Stufen), Einsatzbeginn (Startzeit des Tag-Nacht-Wechsels) und Vorlage. Der Trupp sieht die Karte ohne Auftragswahl.

### 12.4 Hologramm (G4)

`CarrierHologram` zeigt über dem Missionstisch die Galaxie als Scheibe mit Ringen, Sektorgrenzen, Routen in Statusfarben, leuchtenden Planeten und rotem Kriechgeflecht über den Schwarmsektoren. Sie dreht sich langsam um ihre Achse. **Abweichung:** Eine waagerechte Scheibe war vom Deck aus nur als Kante zu sehen. Deshalb neigt sie sich um rund 29° zur Konsole hin. Sobald der Trupp einen Auftrag gewählt hat, zoomt die Scheibe auf den Planeten. Ein Leitstrahl steigt von ihm auf, und darüber erscheint der Globus in der Farbe seines Bioms, bei Dev' Ault in Türkis. Die schwebenden Tafeln zeigen Sektor, Biom, Kontrolle und Routen des Planeten.

### 12.5 Prüfung

- `apps/server/test/galaxy.test.ts`: Umfang, eindeutige IDs, Ringe und Sektoren, kreuzungsfreie Routen, zusammenhängende Bereiche, 1–5 Routen je Planet (Grenzplaneten bis 6), die Startplaneten, alle sieben Schwierigkeitsstufen und die Serverprüfung der Auswahl.
- `apps/client/test/galaxy-map.test.ts`: Kartengeometrie, Ansichten, Kriechgeflecht und unterscheidbare Formen.
- `scripts/playtest-galaxy.mjs`: Browser-Aufnahmen der Konsole (Galaxie, Sektor, Planetkarten, Auftrag) und des Hologramms vor und nach der Wahl.
