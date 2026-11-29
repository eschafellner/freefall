# Missionskonzept: Einsätze mit Substanz

Stand 28.11.2026 · Grundsatzentscheidungen getroffen (Abschnitt 13). Das Konzept baut auf den vorhandenen Systemen auf: Zielgraph, Encounter Director, Horde Director, Kriegerkasten, Albatross, Points of Interest, Wetter und taktische Karte. Es ersetzt sie nicht.

## 1. Ausgangslage

| Element | Heute | Warum es flach wirkt |
| --- | --- | --- |
| Relais | Ein Punkt mit 4,8 m Radius. **E** drücken, 8 s Verbindung halten (`relayDefenseSeconds`). Bravo in Bodenbruch hat gar keine Verteidigung. | Eine Taste, keine Entscheidung. Das Ziel selbst ist nie in Gefahr. 8 s sind kürzer, als eine alarmierte Patrouille zum Ankommen braucht. |
| Nest | Hügel mit 360 LP (Normal) und drei Ausgängen. Er produziert Schaben, bis er zerstört ist. | Ein Lebenspunkte-Schwamm ohne Schwachstelle und ohne Reaktion. Granate, Timing und Position spielen keine Rolle. |
| Ablauf | Alpha → Bravo → Extraktion. | Es gibt keine Wendung und keinen Spannungsbogen. Die Ziele haben nichts mit der Welt zu tun (PoI, Wetter, Albatross). |
| Trupp | Alle machen dasselbe am selben Ort. | Es gibt keine Aufgabenteilung und keinen Grund, sich abzusprechen. |

**Das trägt schon:** Bedrohung mit Rufen und Durchbrüchen, Wellen mit fünf Director-Phasen, vier Kasten mit Trefferzonen und Panzerung, Durchbruchskäfer, die Fahrzeugziele (Albatross-Düsen) angreifen, Granaten mit Abprall und Rollen, PoI mit Proben, Wetter, Markierungen und die taktische Karte. Das Konzept nutzt diese Bausteine für die Ziele.

## 2. Leitlinien

1. **Ein Ziel ist ein Ort, kein Punkt.** Jedes Ziel ist eine Anlage mit Grundriss, Deckung, Zugängen und Schwachstellen.
2. **Ein Ziel hat Stufen:** Lage erfassen → Arbeit unter Druck → Abschluss mit Folge.
3. **Mehr Verben als Schießen und E:** tragen, reparieren, ausrichten, suchen, sprengen, schützen, eskortieren.
4. **Der Schwarm reagiert auf das Ziel** und nicht nur auf Lärm. Jede Stufe hat einen festgelegten Druckimpuls (Richtung, Kastenmix, Stärke).
5. **Aufgaben lassen sich verteilen.** Zu viert lohnt es sich, parallel zu arbeiten. Allein bleibt alles lösbar.
6. **Rückschläge statt Sofort-Fehlschlag.** Ein beschädigtes Relais fällt aus und kann repariert werden.
7. **Erfolg verändert die Mission.** Ein Relais online schaltet Unterstützung frei. Ein zerstörtes Nest senkt den Druck spürbar.
8. **Lesbarkeit.** Jede Stufe hat Marker, HUD-Zeile, Funkspruch und eine eigene Klangsignatur.
9. **Technischer Rahmen.** Alles bleibt serverautoritativ, deterministisch je Seed und innerhalb der gemeinsamen Gegner- und Tickbudgets.

## 3. Relaisstation

### 3.1 Anlage

Eine Relaisstation ist eine Anlage von etwa 24 × 24 m statt eines Terminals. Der Weltgenerator platziert sie als Bauplan wie die PoI-Layouts.

| Bauteil | Rolle |
| --- | --- |
| Antennenmast | Kern der Anlage. Er hat eine eigene **Integrität** (Lebenspunkte), und Gegner können ihn angreifen. |
| Steuerkonsole | Diagnose, Start des Uplinks, Anzeige der Störungen. |
| Generator | Versorgt Mast, Flutlichter und das Abwehrgeschütz der Anlage. |
| 2–3 Schaltkästen | Am Rand der Anlage, ungeschützt. Hier treten Kabelbruch und Überlast auf. |
| Sandsack- und Barrierenring | Zwei bis drei Zugänge erzeugen Engstellen und Flanken. |
| Flutlichter, Abwehrgeschütz | Laufen erst mit Strom. Bei Nacht machen die Lichter einen großen Unterschied. |

Die Anlage passt sich dem Biom an: In der Eiswelt ist die Antenne vereist, in der Wüste ist die Anlage halb versandet, im Wald überwuchert.

### 3.2 Ablauf in drei Stufen

| Stufe | Was der Trupp tut | Was der Schwarm tut |
| --- | --- | --- |
| **1 · Lage erfassen** | An der Konsole **E**. Die Diagnose zeigt 1–3 Störungen (Seed und Schwierigkeit), das HUD listet sie als Teilaufgaben. | Nichts Besonderes. Patrouillen in der Nähe bleiben ein Risiko. |
| **2 · Instandsetzen** | Die Störungen beheben (siehe 3.3), parallel oder nacheinander. | Leichter Druck. Lärm bei Reparaturen zieht Patrouillen an. |
| **3 · Uplink** | Die Verbindung läuft je nach Schwierigkeit 45 s (Leicht) bis 120 s (FREEFALL). Sie läuft nur, solange der Mast Integrität hat und ein Operator in der Anlage ist. | Angekündigte Wellen aus 1–2 Richtungen (HUD: „Kontakt Nordost“). Durchbruchskäfer greifen gezielt den Mast an, wie heute die Düsen. |

Während des Uplinks springt alle 20–30 s ein Schaltkasten heraus (**Überlast**). Zwei Sekunden **E** setzen ihn zurück. Bleibt er draußen, pausiert der Uplink. Das zwingt einen Operator regelmäßig aus der Deckung an den Rand.

Fällt die Integrität auf 0, fällt das Relais aus. Der Fortschritt bleibt in 25-%-Schritten erhalten. Sechs Sekunden **E** am Mast reparieren ihn auf 40 % Integrität. Danach geht es weiter. Ein Relais lässt sich auf jeder Stufe reparieren. Es wird nie endgültig zerstört und führt nie zum Fehlschlag.

### 3.3 Störungen

| Störung | Aufgabe | Verb | Ab Stufe |
| --- | --- | --- | ---: |
| Stromausfall | Die Brennstoffzelle fehlt. Sie liegt an einem PoI oder Wrack in 40–90 m Entfernung oder als Ladung im Albatross-Container. Hinbringen und einsetzen. | Tragen | 1 |
| Schwarmbefall | 3–6 pulsierende Wucherungen überziehen den Mast und setzen Larven frei. Sie müssen gezielt zerschossen werden. Granaten beschädigen auch den Mast. | Präzise schießen | 1 |
| Kabelbruch | 2–3 Schaltkästen am Ring reparieren, je 4 s **E** halten. Schaden unterbricht die Reparatur. | Reparieren | 2 |
| Fehlausrichtung | Zwei Richtkonsolen 15–20 m auseinander innerhalb von 1,5 s gemeinsam bedienen. Allein hält die erste Konsole ein Fenster von 8 s offen. | Absprechen | 3 |
| Datensperre | Die Codekarte liegt bei einem gefallenen Operator oder in einem Feldlager in der Nähe. Ein Signalpeiler im HUD zeigt die Stärke, nicht die Richtung. | Suchen | 3 |
| Unterhöhlt | Ein Keimnest (siehe 4.3) sitzt unter der Anlage und muss zuerst fallen. | Kämpfen | 4 |

Anzahl der Störungen: Leicht und Normal 1, Herausfordernd und Schwer 2, Extrem 2–3, Albtraum und FREEFALL 3.

### 3.4 Folge: Funkfenster

Ein Relais online gibt dem Trupp für den Rest des Einsatzes eine Fähigkeit. Welches Funkfenster ein Relais öffnet, legt der Hauptauftrag fest. Der Trupp wählt es nicht an der Konsole, und das Briefing nennt es vorab. Bei mehreren Relais spielt die Reihenfolge damit eine Rolle: Das erste Relais erleichtert das zweite.

Nachschubabwurf und Sperrfeuer sind gewünscht, aber noch nicht vorhanden. Sie entstehen als eigenes System „Unterstützung“ (Abruf über eine Markierung, Vorwarnung, Einschlag, serverseitige Prüfung) mit 8.4B.

| Funkfenster | Wirkung |
| --- | --- |
| Aufklärung | Die taktische Karte zeigt Nester, PoI und Nebenziele im Umkreis von 150 m. |
| Nachschubabwurf | Einmal eine Versorgungskapsel mit Munition, Stims und Granaten an eine Markierung anfordern. |
| Sperrfeuer | Einmal Artillerie auf eine Markierung. Nach 6 s Vorwarnung schlägt sie in 12 m Radius ein und verletzt auch Operator. |

### 3.5 Relais-Vorlagen

| Vorlage | Inhalt |
| --- | --- |
| Relais aktivieren | Stufen 1 und 2, kurzer Uplink von 20 s. Gut als Teil einer längeren Kette. |
| Relaisverteidigung | Alle drei Stufen mit vollem Uplink. |
| Relaisverbund | 2–3 Relais, die Funkfenster summieren sich. Das letzte Relais gibt einen **Datenkern** aus. Er muss zur Extraktion getragen werden und bildet das Finale. |

## 4. Schwarmnester

### 4.1 Anatomie

Das Nest wird ein Organismus mit Trefferzonen, wie die Kasten sie schon haben.

| Zone | Verhalten |
| --- | --- |
| Panzerhülle | Hohe Panzerklasse. Normale Treffer richten wenig aus. |
| Brutschlünde (die heutigen drei Ausgänge) | Öffnen sich beim Spawnen. 1,5 s vorher bläht sich der Schlund, glüht und atmet hörbar. Offen nimmt er dreifachen Schaden. Eine hineingerollte Granate kostet das Nest etwa 40 % seiner Lebenspunkte. |
| Herz | Ab 33 % reißt die Hülle auf und gibt das Herz frei. Es ist die verwundbarste Stelle. |

Damit belohnt das Nest Timing, Position und die neuen Granaten mit Abprall und Rollen.

### 4.2 Reaktionsphasen

| Schwelle | Reaktion |
| --- | --- |
| 100–66 % | Normale Produktion. |
| 66 % | **Schrei.** Patrouillen im Umkreis von 60 m werden alarmiert, Jäger schlüpfen in einem Schwall. |
| 33 % | **Säure.** Sekretpfützen im Umkreis von 6 m verursachen Schaden pro Sekunde. Die Hülle reißt auf. |
| 0 % | **Kollaps.** Schaben im Umkreis von 25 m geraten 4 s lang in Raserei (schneller, aber ungezielt). Im Rest liegen 2–5 Gewebeproben. Damit hat die Forschung eine zweite Quelle neben den PoI. |

### 4.3 Wachstum

Ein unbehelligtes Nest wächst. Das erzeugt Zeitdruck und Prioritätsentscheidungen.

| Stufe | Merkmale | Bedrohung |
| --- | --- | ---: |
| Keim | Klein, ein Schlund, wenig Lebenspunkte. Durchbrüche starten künftig als Keim. | 3 |
| Hügel | Das heutige Nest. | 5 |
| Bau | Mehr Lebenspunkte, vier Schlünde, Durchbruchskäfer als Wachen. Um ihn wächst **Kriechgeflecht**. | 8 |
| Brutstock | Schickt eigene Wellen und breitet sein Geflecht weiter aus. | 12 |

Zum Start wächst ein Nest langsam und auf allen Stufen gleich: **90 s je Stufe**. Ein Keim ist also nach 4,5 min ein Brutstock. Die Zeit läuft nur, solange das Nest lebt. Eine Staffelung nach Schwierigkeit folgt erst nach den Spieltests. **Kriechgeflecht** bremst Operator um 10 %. Schritte darauf melden ihre Position an das Nest, wie Waffenlärm an die Wahrnehmung.

### 4.4 Großziel „Brutstock ausbrennen“

- Der Brutstock sitzt in einem Krater (Ø 16–20 m). **3–5 Pulsknoten** in 40–80 m Entfernung schützen ihn. Sichtbare Adern im Boden verbinden sie mit ihm. Solange ein Knoten lebt, ist die Haut verhärtet und regeneriert.
- Jeder Knoten ist ein kleines Ziel mit eigenen Wachen. Der Trupp kann sich aufteilen oder gemeinsam von Knoten zu Knoten ziehen.
- Danach öffnet sich der Brutstock. Eine **Thermitladung** aus dem Albatross-Container wird zum Herz getragen und dort mit 4 s **E** gesetzt. Der Zünder läuft 25 s. Durchbruchskäfer versuchen, die Ladung zu zerstören. Wer nicht rechtzeitig aus dem Radius kommt, nimmt Schaden. Die Detonation nutzt das vorhandene Explosionssystem.

### 4.5 Nestarten für den Generator

| Art | Rolle |
| --- | --- |
| Keim, Hügel, Bau, Brutstock | Wachstumsstufen (4.3). |
| Pulsknoten | Schildgeber des Brutstocks. |
| Sporenturm (später) | Versetzt Schwarmgegner in seiner Umgebung in Raserei oder löst einen Sporensturm aus (Wetter). Dadurch wird er zum vorrangigen Ziel. |

## 5. Neue Zielarten

| Zielart | Ablauf | Verben | Anbindung |
| --- | --- | --- | --- |
| **Bergung** | Den Flugschreiber per Signalpeilung im Wrack finden, 6 s freischneiden (löst einen Hinterhalt aus) und zur Extraktion tragen. | Suchen, tragen | PoI `albatross-wreck`, Tragegegenstände |
| **Durchbruch versiegeln** | Ladungen an 2–3 Tunnelmündungen setzen und gemeinsam zünden. Die Durchbruchregion fällt für den Rest des Einsatzes aus. | Tragen, absprechen | `SwarmBreachRegion`, Encounter Director |
| **Rettung** | Einem Notsignal folgen. Die Überlebenden sind versprengte Convicts. Verwundete stabilisieren (mit dem eigenen Stim), dann schließen sie sich an und kämpfen mit. Bis zum Albatross eskortieren. Wer gerettet wird, erhält Strafnachlass. | Suchen, heilen, eskortieren | Convict-KI, PoI `trench` und `field-camp` |
| **Tiefenbohrung** | Den Bohrer starten, drei Bohrphasen. Bei Hitzestau Kühlmittel vom Tank in 20 m Entfernung nachfüllen. Der Lärm zieht ständig Schwarm an. Belohnung: Gestein. | Schützen, pendeln | PoI `survey-rig`, Gesteinsproben |
| **Sensornetz** | Drei Baken auf Anhöhen setzen, je 30 s Kalibrierung in Reichweite. Danach zeigt die Karte das Gebiet. | Erkunden | Geländehöhen, taktische Karte |
| **Geschützstellung** | Die Stellung reparieren, drei Granatkisten aus der Umgebung heranschaffen, Ziel markieren. Das Bombardement zerstört die Nester einer Region. | Reparieren, tragen, markieren | PoI `gun-emplacement`, Markierungen |
| **Biopsie** (Nebenziel) | Innerhalb von 20 s nach dem Tod eines Assaultbreakers oder am offenen Brutstock-Herz eine Gewebeprobe entnehmen. Belohnung: Artefakt. | Gezielt handeln | Forschung |

Am meisten bestehende Technik nutzen Bergung, Durchbruch versiegeln und Rettung.

## 6. Missionsbogen und Ereignisse

### 6.1 Aufbau

Ein Einsatz besteht aus einem **Hauptauftrag** (1–2 Ziele mit Stufen), **Nebenaufträgen** (1–3, auf der Karte nach Funkfenster oder Entdeckung), **Ereignissen** (Director) und **Funden** (PoI).

Spannungsbogen: Landung (ruhig, Convicts sichern) → Anmarsch (Patrouillen, PoI) → Hauptziel 1 (erste Spitze) → **Wendung** → Hauptziel 2 (größere Spitze) → Finale und Extraktion (höchste Spitze). Die Zielstufen steuern die Director-Phasen CALM, BUILDUP, ASSAULT, PEAK und RECOVERY gezielt. Ruhephasen sind damit Absicht und kein Zufall.

### 6.2 Wendungen

Eine Wendung je Einsatz, ausgelöst durch den Abschluss von Hauptziel 1:

- **Überrannt:** Das Funkfenster zeigt, dass am zweiten Relais ein Bau sitzt. Erst das Nest, dann das Relais.
- **Albatross unter Angriff:** Ein Durchbruch nahe der Landezone, die Convicts melden Verluste. Zurückkehren oder den Ballon riskieren.
- **Notsignal:** Überlebende gefunden. Rettung wird zum Nebenziel mit 5 min Frist.
- **Sporensturm:** Das Wetter schlägt um, die Sicht sinkt, der Schwarm gerät in Raserei. Das zweite Ziel findet im Sturm statt.
- **Brutausbruch:** Ein Nest wächst schlagartig zum Brutstock. Das wird ein optionales Großziel mit hoher Belohnung.

### 6.3 Ereignisse unterwegs

Optional, über den Director, begrenzt je Schwierigkeit:

- **Abgestürzte Nachschubkapsel:** Rauchsäule am Horizont. Nach 60 s überrennt der Schwarm sie.
- **Schwarmwanderung:** Ein Strom von Schaben quert die Karte. Ausweichen oder in Deckung abwarten.
- **Großpatrouille:** Eine wandernde Gruppe mit Kriegern. Umgehen oder einen Hinterhalt legen.
- **Versprengter Convict:** Schließt sich dem Trupp an.

Die Ereignisse nutzen einen eigenen Zufallsstrom. Mit abgeschalteten Ereignissen bleiben die bisherigen Golden Traces exakt gleich, wie bei den Kriegerkasten.

### 6.4 Finale

Der Hauptauftrag kann ein Finale festlegen: den Datenkern zur Extraktion tragen, die Sprengladung vor dem Abflug zünden oder einen letzten Uplink während des Albatross-Countdowns halten. Albatross und Ballon bleiben die Extraktionsmethoden.

## 7. Truppspiel und Skalierung

- **Parallele Aufgaben:** Störungen in Stufe 2, Tragen mit Begleitschutz, Richtkonsolen, Pulsknoten.
- **Rollen aus der Ausrüstung:** Wer den KR-12 Koloss trägt, hält den Mast. Ein Späher in SR-4 holt die Brennstoffzelle. Die unterschiedlichen Tempo- und Ausdauerwerte der Rüstungen erzeugen die Rollen von selbst.
- **Allein und zu zweit:** Gleichzeitige Aufgaben werden zu Zeitfenstern, Tragewege werden kürzer. Die Uplink-Dauer bleibt gleich, damit der Druck vergleichbar bleibt.

## 8. Belohnung

- **Qualität statt nur Abschluss:** Endet der Uplink mit mindestens 75 % Integrität, gibt es 10 % mehr SKR. Ein Brutstock bringt eine Einsatzmarke und Gewebe. Jeder gerettete Überlebende bringt EP.
- **Gewebe aus Nestern:** Das verknüpft Nestjagd und Forschung.
- Die bestehenden Obergrenzen gelten weiter (11 Marken je Mission).
- **Zielchronik im Ergebnis:** Welche Störungen, Dauer je Stufe, Ausfälle, Integrität am Ende.

## 9. Präsentation

- **HUD:** Zielkarte mit Stufenliste (erledigt, aktiv, gesperrt), Störungen als Unterpunkte, Integritätsbalken des Masts, Richtung der angekündigten Welle.
- **Taktische Karte:** Grundriss der Anlage, Orte der Störungen, nach Aufklärung auch Pulsknoten und Adern.
- **Funk:** Die Leitstelle auf dem Carrier kommentiert die Stufen („Strom liegt an, Uplink startet“), die Convicts melden die Lage am Albatross.
- **Klang:** Der Generator brummt, der Uplink-Ton steigt mit dem Fortschritt. Das Atemgeräusch kündigt einen offenen Brutschlund an.
- **Musik:** Die Intensität folgt der Stufe.

## 10. Technische Umsetzung

### 10.1 Zielstufen im Zielgraph

`ObjectiveDefinition` erhält Stufen aus wenigen Bausteinen. Die heutigen Arten `activate` und `destroy-nests` werden zu Voreinstellungen dieser Bausteine. Operation Bodenbruch läuft damit unverändert weiter.

| Baustein | Bedingung | Parameter |
| --- | --- | --- |
| `interact` | **E** an einem Ort | Position, Radius, Haltezeit |
| `hold` | Präsenz in der Zone über Zeit, pausiert bei leerer Zone (die heutige Verteidigung) | Dauer |
| `repair-set` | n Teilobjekte instand setzen | Positionen, Haltezeit, Unterbrechung durch Schaden |
| `sync` | Zwei Interaktionen innerhalb eines Fensters | Positionen, Fenster, Solo-Fenster |
| `deliver` | Tragegegenstand an einen Ort bringen | Gegenstandsart, Quelle, Ziel |
| `destroy` | Teilziele zerstören | IDs von Nestern, Wucherungen, Knoten |
| `uplink` | Fortschritt mit Integrität einer Struktur und Störereignissen | Dauer, Struktur, Überlastintervall, Rastschritte |

- Jede Stufe liefert dem Director Ereignisse beim Start, beim Fortschritt und beim Abschluss, jeweils mit einem Druckprofil (Wellenrichtung, Kastenmix, Stärke).
- `ObjectiveSnapshot` erhält die optionalen Felder `stage`, `stageProgress`, `tasks` (Status der Teilaufgaben) und `integrity`. Ältere Clients bleiben kompatibel.

### 10.2 Missionsstrukturen

- Ein neuer `MissionStructureManager` führt Strukturen mit Lebenspunkten, Panzerklasse und Trefferkörper. Er implementiert `CombatTargets` wie der `SwarmNestManager`.
- Gegner greifen Strukturen über die vorhandene Fahrzeugziel-Logik an (heute Durchbruchskäfer gegen Düsen).
- `MissionSnapshot` erhält eine Liste `structures` im 5-Hz-Kanal.

### 10.3 Tragegegenstände

- `PickupSystem` erhält tragbare Gegenstände: Brennstoffzelle, Ladung, Datenkern, Flugschreiber. Ein Gegenstand je Operator, Tempo −25 %, kein Sprint. Der Träger kann nur die Sekundärwaffe benutzen. Die Primärwaffe ist gesperrt, bis er den Gegenstand ablegt. Beim Tod fällt er zu Boden, wie heute die Proben. Der Server prüft die Abgabe.
- Im Client braucht der Operator eine Tragehaltung im Rig.

### 10.4 Nester

- `NestSnapshot` erhält `stage` (Keim bis Brutstock), `vents` (Bitmaske offener Schlünde) und `shieldedBy`.
- `SwarmNestManager` erhält Wachstumstimer, den Schlundzyklus (gekoppelt an den Spawnzyklus, `lastSpawnAt` und `exit` sind schon da), Trefferzonen in `intersect` und Phasenschwellen mit neuen Ereignissen (`SwarmNestPhase`).
- Granaten prüfen den Explosionspunkt gegen offene Schlünde. Die Säure läuft als serverseitiger Flächenschaden.
- Die Werte stehen in `structures.json` und `swarm.json` und lassen sich im Balance-Editor einstellen.

### 10.5 Generator und Welt

- Neue Location-Tags: `relay-site`, `wreck`, `survivor-camp`, `drill-site`, `tunnel`, `brood-site`, `pulse-node`.
- Der Weltgenerator platziert Relaisanlagen als Baupläne. Das bedeutet Weltgenerator Version 4, neue Welt-IDs und neu gesetzte Referenztraces.
- Vorlagen v2 mit Stufen. Die Störungen kommen aus einem eigenen Seed-Strom. `MISSION_GENERATOR_VERSION` steigt auf 2.
- Der Validator prüft die Erreichbarkeit der Gegenstandsquellen, Abstände und die Verträglichkeit von Stufen und Schwierigkeit.
- Operation Bodenbruch erhält eine Version 2 mit Relaisanlagen an den Positionen von Alpha und Bravo.

### 10.6 Prüfung

- **Unit-Tests:** jeder Baustein, Ausfall und Reparatur, Sync-Fenster, Tragen mit Tod und Abgabe, Nestphasen, Wachstum, Knotenschild.
- **Golden Traces:** Mit abgeschalteten Neuerungen bleiben sie identisch. Für die Vorlagen v2 entstehen neue.
- **Browser-Playtests:** Relaisanlage je Biom, Nestanatomie und Brutstock (nach dem Muster von `scripts/playtest-*.mjs`).
- **Performance:** Strukturen, Kriechgeflecht und Säure bleiben auf FREEFALL mit 1.000 Gegnern im Tickbudget.

## 11. Reihenfolge

| Schritt | Inhalt | Ergebnis |
| --- | --- | --- |
| 8.4A | Zielstufen, Missionsstrukturen, Tragegegenstände | **Umgesetzt 28.11.2026** ([Zielstufen](ZIELSTUFEN.md)), Bodenbruch unverändert |
| 8.4B | Relaisstation: Anlage, Diagnose, sechs Störungen, Uplink mit Integrität, Funkfenster; neues Unterstützungssystem mit Nachschubabwurf und Sperrfeuer | **Umgesetzt 28.11.2026** ([Relaisstation](RELAISSTATION.md)); Datensperre, Unterhöhlt und Klang 29.11.2026, Relais-Vorlagen v3 |
| 8.4C | Nestanatomie: Schlünde, Phasen, Säure, Gewebe, Wachstum Keim → Bau, Kriechgeflecht | **Umgesetzt 28.11.2026** ([Nestanatomie](NESTANATOMIE.md)); Kriechgeflecht und Atmen 29.11.2026 |
| 8.4D | Brutstock mit Pulsknoten und Thermitladung | Großziel „Brutstock ausbrennen“ |
| 8.4E | Bergung, Durchbruch versiegeln, Rettung; Wendungen, Ereignisse, Missionsbogen | Generator v2 vollständig |
| 8.4F | Spieltests mit Vierertrupps, Abstimmung, Funk und Musik | Abnahme |

Die größte Wirkung pro Aufwand haben 8.4B und 8.4C. Danach fühlen sich die beiden bestehenden Zielarten schon grundlegend anders an.

## 12. Beispiel: Relaisverbund auf der Eiswelt, Schwer, vier Operator

1. Der Albatross landet in der Dämmerung. Die Convicts sichern, der Trupp zieht nach Norden. Unterwegs holt ein Späher an einem Feldlager Munition.
2. **Relais Alpha:** Die Diagnose meldet Stromausfall und Kabelbruch. Zwei Operator reparieren die Schaltkästen, der Späher holt die Brennstoffzelle aus einem Wrack 70 m entfernt, der Koloss sichert die Konsole.
3. **Uplink 75 s:** Die Leitstelle meldet Kontakt aus Nordost und Westen. Ein Durchbruchskäfer erreicht den Mast, die Integrität fällt auf 30 %. Zwei Überlasten ziehen jemanden an den Rand. Alpha steht mit 52 % Integrität, Funkfenster **Aufklärung**.
4. **Wendung:** Die Karte zeigt einen Bau direkt an Relais Bravo und einen Notsender in einem Graben.
5. Der Trupp teilt sich nicht. Er zerstört zuerst den Bau. Eine Granate rollt in den offenen Schlund, bei 33 % weichen alle der Säure aus, das Herz fällt. Im Rest liegen vier Gewebeproben.
6. **Relais Bravo:** Fehlausrichtung. Zwei Operator bedienen die Richtkonsolen gemeinsam, die anderen decken sie. Der Uplink läuft im aufziehenden Schneesturm.
7. Bravo gibt den **Datenkern** aus. Der Koloss trägt ihn zum Albatross, der Trupp eskortiert ihn. Der Countdown läuft, die letzte Welle kommt, der Kern ist an Bord.

## 13. Entscheidungen (28.11.2026)

| Frage | Entscheidung |
| --- | --- |
| Uplink-Dauer | 45 s (Leicht) bis 120 s (FREEFALL), nach Schwierigkeit gestaffelt. |
| Endgültige Zerstörung eines Relais | Nein. Ein Relais kann auf jeder Stufe repariert werden. |
| Waffe beim Tragen | Ja, aber nur die Sekundärwaffe. |
| Funkfenster | Fest als Teil des Hauptauftrags festgelegt. Der Trupp wählt es nicht. |
| Nestwachstum | Langsamer Start mit 90 s je Stufe, auf allen Schwierigkeitsstufen gleich. |
| Rettung | Die Überlebenden sind Convicts. Wer gerettet wird, erhält Strafnachlass. |
| Unterstützung (Nachschubabwurf, Sperrfeuer) | Gewünscht. Es gibt noch keine Implementierung. Das System entsteht mit 8.4B. |

[Missionssystem](MISSION_SYSTEM.md) · [Zielgraph](OBJECTIVE_GRAPH.md) · [Auftragsvorlagen](MISSION_TEMPLATES.md) · [Schwarmnester](SWARM_NEST_SYSTEM.md) · [Encounter Director](ENCOUNTER_DIRECTOR.md)
