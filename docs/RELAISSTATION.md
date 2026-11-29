# Relaisstation und Funkfenster (8.4B)

Stand 28.11.2026. Umsetzung von Abschnitt 3 des [Missionskonzepts](MISSIONSKONZEPT.md) auf den Bausteinen der [Zielstufen](ZIELSTUFEN.md). Ein Relais ist eine Anlage mit Kollision, Störungen nach Schwierigkeit und einem Uplink unter Druck. Wer ein Relais hochbringt, öffnet ein Funkfenster.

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
2. **Instandsetzen:** Die Störungen folgen der Schwierigkeit (`RELAY_FAULT_LEVELS` 1/3/6): eine Störung bis Normal, zwei ab Herausfordernd, drei ab Albtraum. Die erste ist immer Stromausfall oder Schwarmbefall. Reihenfolge und Fundort der Brennstoffzelle hängen an der Anlage (`relayFaults`, `relayFuelSource`).
   - **Stromausfall:** Die Brennstoffzelle liegt 26–40 m entfernt. Sie wird zum Generator getragen und eingesetzt.
   - **Schwarmbefall:** Vier Wucherungen hängen am Mast (140 LP, weiches Gewebe). Sie werden zerschossen oder gesprengt und setzen alle 12 s eine Schabe frei.
   - **Kabelbruch:** An zwei Schaltkästen je 4 s E halten.
   - **Fehlausrichtung:** Zwei Richtantennen innerhalb von 1,5 s bedienen. Allein bleiben 8 s.
3. **Uplink:** Relaisverteidigung nach Schwierigkeit 45–120 s mit Überlast alle 18–28 s an einem der Schaltkästen. „Relais aktivieren“ dauert 20 s ohne Überlast. Bleibt ein Gegenstand einer Aufgabe liegen, verschwindet er, sobald die Aufgabe erfüllt ist.

### Druck während des Uplinks

- Nach 8 s und dann alle 20 s ruft der Schwarm Verstärkung an die Anlage: einen Durchbruch in der Nähe oder ein verstärktes Nest. Dazu kommt Lärm wie bei einem Rettungssignal (`STAGE_RULES.uplinkPressure*`).
- Das HUD nennt die Richtung neuer Durchbrüche im Umkreis von 75 m („Kontakt Nordost“).
- Nur die schweren Kasten (Durchbruchskäfer, Assaultbreaker, `vehicleTargets: 'thrusters'`) greifen den Mast gezielt an. Sie verlassen dafür ihren Operator, wenn der Mast näher liegt. Schaben und Jäger kämpfen gegen den Trupp.
- Granaten am Mast kosten ihn die Hälfte ihres Schadens. Wer Wucherungen am Mast sprengt, beschädigt ihn also mit.

## Funkfenster

Welches Fenster ein Relais öffnet, legt der Auftrag fest (Entscheidung 28.11.2026). In Bodenbruch und im Generator öffnet das erste Hauptrelais Aufklärung und Nachschubabwurf, jedes weitere Sperrfeuer.

| Fenster | Wirkung | Taste |
| --- | --- | --- |
| Aufklärung | Die Lagekarte zeigt im Umkreis von 150 m um das Relais Nester (rote Kreuze) und Fundorte. | – |
| Nachschubabwurf | Eine Kapsel landet 6 s nach dem Abruf an der eigenen Markierung. Sie zerquetscht Gegner im Umkreis von 2,2 m und legt zwei Munitionsboxen, einen Erste-Hilfe-Kasten und eine Granatenkiste aus. | T |
| Sperrfeuer | Nach 6 s schlagen 10 Granaten über 3,2 s in 12 m Radius ein (230 Schaden, 5,5 m Radius). Sie treffen auch Operator, Convicts und den eigenen Mast. | F |

Abgerufen wird an die eigene Markierung (mittlere Maustaste). Ohne Markierung meldet das HUD „Zuerst eine Markierung setzen“. Die Abrufe gelten für den ganzen Trupp, dazwischen liegen mindestens 2 s. Server: `apps/server/src/mission/Support.ts` (Nachricht `mission-support`). Das Sperrfeuer nutzt den Granatenpfad (`Grenades.drop`), deshalb gelten Deckung, Friendly Fire und die Explosionsdarstellung wie bei Handgranaten.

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
- **Missionsgenerator v2:** Die Vorlagen `relay-defense` und `relay-chain` (Version 2) erzeugen Relaisstationen. Der Validator prüft Konsole statt Relaismitte.

## Prüfung

- `apps/server/test/relay-station.test.ts`: Bauplan und Lücken, Störungen je Stufe, gleiche Anlage in Welt und Profil, Wucherungen mit Larven, Funkfenster, Nachschubabwurf und Sperrfeuer, Granaten am Mast.
- `apps/client/test/relay-presentation.test.ts`: Himmelsrichtung, Kontakt- und Funkfensterzeilen, Hinweis am Uplink, Aufklärung auf der Karte.
- `apps/server/test/support/relays.ts`: `holdUplink` hält einen Uplink mit Spieleingaben. Ein Operator setzt Überlasten zurück und repariert den Mast, ohne dabei zu schießen. Die Generator-Durchläufe in `procedural-mission.test.ts` nutzen ihn, mit geschütztem Trupp: Der einfache Schuss-Bot hält den Uplink nicht. Die Balance gehört in Spieltests.
- `scripts/playtest-relay.mjs [Ausgabe]`: Browser-Aufnahmen der Anlage, Überlast, Mastausfall, Aufklärungskarte, Kapsel und Sperrfeuer.

## Offen

- Abstimmung im Spieltest: Integrität des Masts, Abstand der Verstärkungen, Dauer bei kleinen Trupps. Danach wandern die Werte in die Balance-Registry.
- Aufgaben „Datensperre“ und „Unterhöhlt“ aus dem Konzept sind noch nicht gebaut.
- Klang für Abwurf, Sperrfeuer-Vorwarnung und Uplink fehlt. Die Explosionen nutzen den Granatenklang.
