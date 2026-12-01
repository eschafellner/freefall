# Relaisstation und Funkfenster (8.4B)

Stand 29.11.2026 (Datensperre, Unterhöhlt und Klang seit 29.11.2026). Umsetzung von Abschnitt 3 des [Missionskonzepts](MISSIONSKONZEPT.md) auf den Bausteinen der [Zielstufen](ZIELSTUFEN.md). Ein Relais ist eine Anlage mit Kollision, Störungen nach Schwierigkeit und einem Uplink unter Druck. Wer ein Relais hochbringt, öffnet ein Funkfenster.

## Anlage

Bauplan: `relayCompound` in `packages/shared/src/definitions/relayStation.ts`. Welt (Kollider, Art `relay`), Server (Zielpunkte) und Client (`RelayStationView`) rechnen aus Ort und Vierteldrehung. Die Drehung ergibt sich aus ID und Lage (`relayTurn`).

| Bauteil | Lage (lokal) | Rolle |
| --- | --- | --- |
| Antennenmast | Mitte, 14 m Gittermast | Struktur mit 1.200 Integrität. Die Lampe zeigt den Zustand: grün intakt, gelb beschädigt, rot ausgefallen, blinkend bei laufendem Uplink. |
| Konsole | nahe dem Mast | Diagnose und Start des Uplinks |
| Generator | an der geschlossenen Westseite | Steckplatz der Brennstoffzelle |
| 2 Schaltkästen | Nordost- und Südwestecke | Kabelbruch und Überlast; bei Überlast glüht der Kasten rot |
| 2 Richtantennen | Südost- und Nordwestecke, 18 m auseinander | Ausrichtung (zwei Konsolen gemeinsam) |
| Sandsackring | 19 × 19 m | Lücken von 6 m im Norden, Osten und Süden, Westen geschlossen |

Alle Bedienpunkte sind von der Landezone aus erreichbar. Das prüft der Generator für jede Anlage. Geprüft wurden 240 erzeugte Welten und Bodenbruch.

## Ablauf

1. **Lage erfassen:** E an der Konsole.
2. **Instandsetzen:** Die Störungen folgen der Schwierigkeit (`RELAY_FAULT_LEVELS` 1/3/6): eine Störung bis Normal, zwei ab Herausfordernd, drei ab Albtraum. Die erste ist immer Stromausfall oder Schwarmbefall, die beiden anderen kommen aus den übrigen fünf. Datensperre gibt es ab Herausfordernd, Unterhöhlt ab Schwer (`RELAY_FAULT_MIN`). Liegt Unterhöhlt auf dem zweiten Platz, vertritt sie auf Herausfordernd eine andere Störung (`maxLevel` der Aufgabe). Reihenfolge und Fundorte hängen an der Anlage (`relayFaults`, `relayFuelSource`, `relayCodeSource`).
   - **Stromausfall:** Die Brennstoffzelle liegt 26–40 m entfernt. Sie wird zum Generator getragen und eingesetzt.
   - **Schwarmbefall:** Vier Wucherungen hängen am Mast (140 LP, weiches Gewebe). Sie werden zerschossen oder gesprengt und setzen alle 12 s eine Schabe frei.
   - **Kabelbruch:** An zwei Schaltkästen je 4 s E halten.
   - **Fehlausrichtung:** Zwei Richtantennen innerhalb von 1,5 s bedienen. Allein bleiben 8 s.
   - **Datensperre (ab Herausfordernd):** Die Codekarte liegt 44–64 m entfernt bei einem gefallenen Operator oder in einem verlassenen Feldlager (`relayCache`), abseits der Brennstoffzelle. Sie hat weder Lichtsäule noch Marker. Der **Signalpeiler** im HUD zeigt nur die Stärke (fünf Balken, Reichweite 90 m), keine Richtung. Erst im Umkreis von 10 m oder in aufgeklärtem Gebiet erscheint die Karte als Marker, die Lagekarte zeigt sie nach Aufklärung als Fundort. Am Fundort blinkt eine Signallampe, solange die Karte dort liegt. Die Karte ist leicht: Wer sie trägt, bleibt voll beweglich und behält alle Waffen. An der Konsole wird sie mit **E** eingelesen.
   - **Unterhöhlt (ab Schwer):** Nach der Diagnose bricht im Ring zwischen Mast, Generator und Richtantenne ein Keimnest auf. Die eigene Stufe „Anlage freilegen“ endet erst, wenn es fällt, danach beginnt die Instandsetzung. Unbehelligt wächst der Keim wie jedes Nest (90 s je Stufe). Ein Bau überzieht die Anlage mit Kriechgeflecht ([Nestanatomie](NESTANATOMIE.md)).
3. **Uplink:** Relaisverteidigung nach Schwierigkeit 45–120 s mit Überlast alle 18–28 s an einem der Schaltkästen. „Relais aktivieren“ dauert 20 s ohne Überlast. Bleibt ein Gegenstand einer Aufgabe liegen, verschwindet er, sobald die Aufgabe erfüllt ist.

### Druck während des Uplinks

- Nach 8 s und dann alle 20 s ruft der Schwarm Verstärkung an die Anlage: einen Durchbruch in der Nähe oder ein verstärktes Nest. Dazu kommt Lärm wie bei einem Rettungssignal (`STAGE_RULES.uplinkPressure*`).
- Das HUD nennt die Richtung neuer Durchbrüche im Umkreis von 75 m („Kontakt Nordost“).
- Nur die schweren Kasten (Durchbruchskäfer, Assaultbreaker, `vehicleTargets: 'thrusters'`) greifen den Mast gezielt an. Sie verlassen dafür ihren Operator, wenn der Mast näher liegt. Schaben und Jäger kämpfen gegen den Trupp.
- Granaten am Mast kosten ihn die Hälfte ihres Schadens. Wer Wucherungen am Mast sprengt, beschädigt ihn also mit.

## Funkfenster

Welches Fenster ein Relais öffnet, legt der Auftrag fest (Entscheidung 28.11.2026). In Bodenbruch und im Generator öffnet das erste Hauptrelais Aufklärung und Nachschub, jedes weitere Sperrfeuer. Seit 01.12.2026 ist der Nachschub der MULE, ein Teamgerät mit eigenem Countdown ([Taktikausrüstung](TAKTIKAUSRUESTUNG.md#mule--modular-utility-logistics-equipment)): Der Nachschub-Grant setzt diesen Countdown zurück, statt eine Ladung zu geben.

| Fenster | Wirkung | Muster |
| --- | --- | --- |
| Aufklärung | Die Lagekarte zeigt im Umkreis von 150 m um das Relais Nester (rote Kreuze) und Fundorte. | – |
| Nachschub (MULE) | Setzt den Countdown des MULE zurück. Der 40-Fuß-Container landet 5 s nach dem Abruf am Pfeil, zerquetscht alles darunter, bleibt als Deckung liegen; jeder Operator füllt dort zweimal voll auf. | 1-4-7-8-9 |
| Sperrfeuer | Nach 6 s schlagen 10 Granaten über 3,2 s in 12 m Radius ein (230 Schaden, 5,5 m Radius). Sie treffen auch Operator, Convicts und den eigenen Mast. | 1-5-9-6-3 |

Seit 01.12.2026 wird über die [Taktikausrüstung](TAKTIKAUSRUESTUNG.md) abgerufen: STRG, Muster zeichnen, mit der OBD-7 das Ziel markieren. Die Tasten T und F und der Abruf an die Markierung sind entfallen. Die Ladungen gelten für den ganzen Trupp, der Schuss verbraucht eine, zwischen zwei Abrufen liegen mindestens 2 s (Funk belegt). Ein Pfeil ohne gültiges Ziel gibt die Ladung zurück. Server: `apps/server/src/mission/Support.ts` (Ladungen, Funkabstand, Abrufe) und `Tactical.ts` (Muster, Pfeil). Das Sperrfeuer nutzt den Granatenpfad (`Grenades.drop`), deshalb gelten Deckung, Friendly Fire und die Explosionsdarstellung wie bei Handgranaten.

## Klang

Seit 29.11.2026 erzeugt `apps/client/src/audio/ObjectiveAudio.ts` die Missionsklänge im Code. Es gibt keine Fremddateien, die Klänge laufen über dieselben Busse, Stimmenbudgets und Raumpositionen wie die Samples.

| Klang | Wann | Wo |
| --- | --- | --- |
| Generatorbrummen | Ab der Instandsetzung, sobald keine Brennstoffzelle mehr fehlt | am Generator, bis 30 m |
| Uplink-Ton | Datentakt bei laufendem Uplink, die Tonhöhe steigt mit dem Fortschritt; er setzt aus, solange der Uplink steht | am Mast, bis 60 m |
| Sperrfeuer-Vorwarnung | Zweiton-Warnung beim Abruf über Funk, für den ganzen Trupp | Funk |
| Pfeifen | Vor jeder zweiten Granate des Sperrfeuers, 1,15 s bis zum Einschlag | am Ziel, bis 130 m |
| MULE | tiefes Anflugrauschen vor dem Aufschlag, dann Blech und Boden (`slam`), Wände knarren und schlagen auf (`clank`) | am Ziel, bis 200 m |
| Peilton | Signalpeiler der Datensperre: piept alle 1,6 s bei schwachem bis alle 0,22 s bei vollem Signal und wird dabei etwas höher; nur der lebende Operator selbst hört ihn | Interface |

Der Hörtest in den Audio-Einstellungen („Zielklänge anhören“) spielt alle Zielklänge nacheinander ohne Raumposition ab und nennt den laufenden Klang auf dem Knopf.

## Netzwerk

| Feld oder Ereignis | Inhalt |
| --- | --- |
| `MissionSnapshot.growths` | Wucherungen mit Lage, Höhe, LP, letztem Treffer und letzter Larve |
| `MissionSnapshot.support` | Abrufe je Art, laufende Abrufe und aufgeklärte Kreise |
| `GrenadeState.shell` | Granate des Sperrfeuers; der Client zeichnet keinen Kanister |
| `SwarmGrowthDestroyed`, `SupportGranted`, `SupportCalled`, `SupportArrived` | Ereignisse für Darstellung und Telemetrie |
| Debug `objective-stage` | Schließt die laufende Stufe ab (Debug-Menü „Stufe abschließen“) |

## Welten und Aufträge

- **Operation Bodenbruch v2:** Alpha (−99/30, Relaisverteidigung) und Bravo (92/−53, Relais aktivieren, nach Alpha). Die Anlagen ersetzen die früheren Terminals und Barrieren. Die Golden Traces wurden neu gesetzt ([Balance-Workflow](BALANCE_WORKFLOW.md)).
- **Weltgenerator v4:** An jedem der drei Relaisorte steht eine Anlage, die eingeebnete Fläche ist größer. Alle Welt-IDs sind neu.
- **Missionsgenerator v3 (29.11.2026):** Die Vorlagen `relay-defense` und `relay-chain` (Version 3) erzeugen Relaisstationen mit allen sechs Störungen. Der Validator prüft die Konsole und, ob die Fundorte von Brennstoffzelle und Codekarte frei und zu Fuß erreichbar sind. Pläne aus v2 werden abgelehnt.

## Prüfung

- `apps/server/test/relay-station.test.ts`: Bauplan und Lücken, Störungen je Stufe, gleiche Anlage in Welt und Profil, Wucherungen mit Larven, Funkfenster, Nachschubabwurf und Sperrfeuer, Granaten am Mast.
- `apps/client/test/relay-presentation.test.ts`: Himmelsrichtung, Kontakt- und Funkfensterzeilen, Hinweis am Uplink, Aufklärung auf der Karte.
- `apps/server/test/relay-faults.test.ts`: Störungen je Stufe mit Datensperre und Unterhöhlt, Codekarte vom Fundort zur Konsole mit Primärwaffe, Keimnest im Ring vor der Instandsetzung, Kriechgeflecht.
- `apps/client/test/mission-faults.test.ts`: Signalpeiler, Stufenzählung, Codekarte auf der Lagekarte, Prediction auf Kriechgeflecht, Klangsynthese, Peilton, Geflecht-Hinweis und Geflecht auf der Lagekarte.
- `scripts/playtest-faults.mjs [Ausgabe]`: Browser-Aufnahmen von Signalpeiler, Fundort, Keimnest unter der Anlage und Kriechgeflecht, dazu HUD-Zeile und Lagekarte auf dem Geflecht und der Hörtest-Knopf.
- `apps/server/test/support/relays.ts`: `holdUplink` hält einen Uplink mit Spieleingaben. Ein Operator setzt Überlasten zurück und repariert den Mast, ohne dabei zu schießen. Die Generator-Durchläufe in `procedural-mission.test.ts` nutzen ihn, mit geschütztem Trupp: Der einfache Schuss-Bot hält den Uplink nicht. Die Balance gehört in Spieltests.
- `scripts/playtest-relay.mjs [Ausgabe]`: Browser-Aufnahmen der Anlage, Überlast, Mastausfall, Aufklärungskarte, Kapsel und Sperrfeuer.

## Offen

- Abstimmung im Spieltest: Integrität des Masts, Abstand der Verstärkungen, Dauer bei kleinen Trupps. Danach wandern die Werte in die Balance-Registry.
- Die Requisiten der Fundorte (gefallener Operator, Feldlager) sind einfache Grundkörper.
- Die Klänge sind synthetisch. Sie können später durch aufgenommene Klänge ersetzt werden.
