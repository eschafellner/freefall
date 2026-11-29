# Nest als Organismus (8.4C)

Stand 29.11.2026 (Kriechgeflecht und Atmen seit 29.11.2026). Umsetzung von Abschnitt 4.1–4.3 des [Missionskonzepts](MISSIONSKONZEPT.md). Grundlage bleibt der `SwarmNestManager` ([Permanente Schwarmnester](SWARM_NEST_SYSTEM.md)). Werte vorläufig in `NEST_STAGES` und `NEST_ANATOMY` (`packages/shared/src/contracts/mission.ts`), nach den Spieltests in `structures.json`.

## Wachstum

| Stufe | Lebenspunkte | Brutschlünde | Größe | Bedrohung | Weiter nach |
| --- | ---: | ---: | ---: | ---: | --- |
| Keim | 40 % | 1 | 0,55 | 0,6 | 90 s |
| Hügel | 100 % | 3 | 1 | 1 | 90 s |
| Bau | 180 % | 4 | 1,35 | 1,6 | – |

- Startnester beginnen als Hügel, Durchbrüche als Keim. Unbehelligt wächst ein Nest alle 90 s eine Stufe, auf allen Schwierigkeitsstufen gleich (Entscheidung 28.11.2026). Der Anteil der Lebenspunkte bleibt beim Wachsen erhalten.
- Wächst ein Nest zum Bau, bekommt es ab Normal einen Durchbruchskäfer als Wache dazu.
- Trefferkörper, Austrittspunkte und Spawn-Abstand wachsen mit der Stufe.
- Die Bedrohung zählt das Gewicht der Nester (`perActiveNest` × Gewicht) statt ihrer Zahl. Ein früh zerstörter Keim senkt den Druck weniger als ein Bau, wächst aber nicht mehr nach.
- Der Brutstock mit Pulsknoten folgt in 8.4D.

## Kriechgeflecht

- Um jeden lebenden Bau liegen 9 m Kriechgeflecht (`NEST_ANATOMY.creepRadius`). Darauf gehen und sprinten Operator 10 % langsamer (`creepMobility`). Server und Client-Prediction rechnen dieselben Flächen aus den Nestern (`creepZones`), der Server aus den aktiven Nestern, die Prediction aus dem Missions-Snapshot.
- Schritte auf dem Geflecht melden sich einmal je Sekunde wie Waffenlärm an die Wahrnehmung des Schwarms (Hörweite 36 m, Lebensdauer eines Schusses), wenn der Operator sich bewegt. Geduckt bleibt er unbemerkt.
- Fällt der Bau, bremst das Geflecht sofort nicht mehr und welkt in 3 s. Wächst ein Nest zum Bau, breitet es sein Geflecht in 8 s aus.
- Darstellung: dunkelrote, geäderte Fläche mit ausgefranstem Rand, die dem Gelände folgt (`SwarmBreachController`).
- HUD: Solange der eigene Operator auf dem Geflecht steht, zeigt die Hinweiszeile „Kriechgeflecht · Schritte hörbar · ducken“, geduckt „Geduckt · leise“ (`creepAlert`).
- Lagekarte: Geflecht erscheint als roter Kreis, wenn ein lebender Operator des Trupps höchstens 50 m vom Rand entfernt ist (`MAP_CREEP_SIGHT`) oder die Aufklärung das Gebiet aufgedeckt hat. Das Nest selbst bleibt außerhalb der Aufklärung unmarkiert.

## Schwachstellen

- **Brutschlünde:** Der nächste Austritt öffnet sich 1,5 s vor seinem Spawn und bleibt 1 s danach offen (`NestSnapshot.vents`, Bitmaske). Ein Treffer aus der Richtung eines offenen Schlunds (±40°) zählt dreifach. Von der anderen Seite ist der Hügel gepanzert wie bisher.
- **Granate in den Schlund:** Detoniert eine Granate höchstens 1,8 m vor einem offenen Schlund, kostet sie das Nest zusätzlich 40 % seiner Lebenspunkte. Rollen und Abprallen der Granaten (2026-11-28) machen das gezielt möglich.
- **Herz:** Ab 1/3 ist die Hülle aufgerissen. Jeder Treffer zählt 1,5-fach.

## Reaktionen

| Schwelle | Reaktion |
| --- | --- |
| 2/3 | **Schrei:** Lärm wie ein Rettungssignal alarmiert die Gruppen ringsum, und das Nest stößt sofort 2 Jäger aus (+1 je drei Schwierigkeitsstufen, auf Leicht Schaben), alle 0,4 s einen. |
| 1/3 | **Säure:** 6 m um das Nest, 12 s lang, 8 Schaden pro Sekunde für Operator (alle halbe Sekunde). Die Hülle reißt auf. |
| 0 | **Kollaps:** Gegner im Umkreis von 25 m greifen 4 s lang nicht an (Schock). Im Rest liegen 2–5 Gewebeproben, abhängig von der Nest-ID. |

Das Konzept nannte für den Kollaps Raserei oder Fluchtreflex. Umgesetzt ist der Schock, weil das ECS kein Tempo je Gegner führt. Die Gewebeproben sind eine zweite Quelle für die [Forschung](FORSCHUNG.md) neben den Points of Interest. Sie zählen wie alle Proben nur bei Extraktion und unterliegen dem Truppenlimit.

## Klang

Öffnet sich ein Brutschlund in bis zu 26 m Entfernung, holt das Nest hörbar Luft. Der Klang ist synthetisch (`ObjectiveAudio`) und kommt höchstens alle 1,2 s je Nest ([Relaisstation › Klang](RELAISSTATION.md#klang)).

## Netzwerk und Darstellung

| Feld oder Ereignis | Inhalt |
| --- | --- |
| `NestSnapshot.stage`, `exits`, `vents`, `phase`, `growsAt` | Stufe, Zahl der Schlünde, offene Schlünde, Phase und nächstes Wachstum |
| `MissionSnapshot.hazards` | Säureflächen mit Radius und Laufzeit |
| `SwarmNestGrew`, `SwarmNestPhase` | Wachstum und Phasen (Hinweise im HUD) |
| `SwarmNestDestroyed.stage` | Stufe beim Kollaps |

`SwarmBreachController` zeichnet die Nester nach Stufe skaliert mit 1–4 Schlünden. Offene Schlünde glühen orange, ab 1/3 pulsiert oben das freiliegende Herz, und die Säure liegt als grüne Fläche am Boden. Der Nest-Marker nennt die Stufe („Schwarmnest · Bau“). Das HUD meldet „Nest schreit“, „Nest reißt auf“ und „Ein Schwarmnest ist zum Bau gewachsen“.

## Prüfung

- `apps/server/test/nest-anatomy.test.ts`: Stufen und Wachstum, Schlund nur aus seiner Richtung, Herz, Granate am Schlund, Phasen, Schrei-Schwall mit Jägern, Säureschaden, Schock und Gewebe.
- `apps/server/test/mission.test.ts`: Das Gewehr zerstört das Startnest mit weniger Treffern als vorher; Phasen und Gewebeproben kommen vor.
- Golden Traces neu gesetzt ([Balance-Workflow](BALANCE_WORKFLOW.md)).
- `scripts/playtest-nest.mjs [Ausgabe]`: Browser-Aufnahmen von Hügel, Keim, Bau, Säure und Kollaps.
- `apps/server/test/relay-faults.test.ts` und `apps/client/test/mission-faults.test.ts`: Kriechgeflecht bremst um 10 % (auch in der Prediction), Schritte werden gehört, geduckt nicht, nach dem Fall des Baus keine Bremse mehr.

## Offen

- Kriechgeflecht des Brutstocks (größer, breitet sich aus) folgt mit 8.4D.
- Spieltests: Wachstumszeit, Schaden der Säure, Größe des Schwalls, Bremse und Hörweite des Geflechts.
