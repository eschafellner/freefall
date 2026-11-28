# Zielstufen, Missionsstrukturen und Tragegegenstände (8.4A)

Stand 28.11.2026. Grundlage für die Relaisstation (8.4B) und die neuen Zielarten aus dem [Missionskonzept](MISSIONSKONZEPT.md). Operation Bodenbruch nutzt nichts davon und läuft unverändert, die Golden Traces sind gleich geblieben.

## Gestufte Ziele

Die Zielart `staged` (`ObjectiveDefinition`) hat einen Ort (Kreis um die Anlage), Stufen und optional Strukturen. Die Stufen laufen nacheinander. Die Teilaufgaben einer Stufe sind gleichzeitig offen, und die Stufe endet, wenn alle erfüllt sind. Typen und Regeln: `packages/shared/src/definitions/objectiveStages.ts`. Laufzeit: `apps/server/src/mission/StagedObjective.ts`, eingebunden im `ObjectiveManager`.

| Baustein | Bedingung | Parameter |
| --- | --- | --- |
| `interact` | **E** im Radius. Mit `holdSeconds` beginnt eine Haltezeit (Reparatur). | Ort, Radius, Haltezeit |
| `hold` | **E** startet die Zone. Die Zeit läuft nur mit einem Operator am Boden im Radius. | Ort, Radius, Dauer |
| `sync` | Zwei Punkte innerhalb des Fensters bedienen. Wer allein lebt, bekommt das lange Fenster. | zwei Punkte, Fenster, Solo-Fenster |
| `deliver` | Beim Stufenstart liegen die Gegenstände an ihren Fundorten. **E** in der Abgabezone mit dem passenden Gegenstand zählt. | Gegenstandsart, Fundorte, Abgabezone |
| `destroy` | Bestimmte Startnester zerstören. Nester, die schon vor der Stufe gefallen sind, zählen mit. | Nestpositionen |
| `uplink` | **E** startet den Uplink. Er läuft nur mit Operator in der Zone, intakter Struktur und ohne offene Überlast. | Ort, Radius, Struktur, Dauer, Überlast |

- **Haltezeit:** Ein Operator hält höchstens eine. Schaden, Feuer, eine laufende Aktion (Wechsel, Granate, Stim), das Verlassen des Radius oder das Abheben vom Boden brechen sie ab (Rückmeldung „Unterbrochen“).
- **Uplink-Dauer:** Ohne feste Angabe nach Schwierigkeit 45, 60, 75, 85, 95, 110 und 120 s (`STAGE_RULES.uplinkSeconds`).
- **Überlast:** In zufälligen Abständen springt einer der Überlastpunkte heraus. Der Uplink steht, bis jemand ihn mit Haltezeit zurücksetzt. Die Abstände kommen aus einem eigenen Zufallsstrom der Ziele (Raumseed ^ `0x51a6e`), die übrigen Ströme bleiben unberührt.
- **Ausfall:** Fällt die Struktur auf 0, steht der Uplink und sein Fortschritt rastet auf die letzte erreichte Viertelstufe zurück (`STAGE_RULES.uplinkStep`). **E** an der Struktur repariert sie mit Haltezeit auf `repairRestore` ihrer Lebenspunkte. Eine Struktur wird nie endgültig zerstört.
- **Director:** `ObjectiveManager.defending` ist wahr, solange ein Uplink oder eine Zone mit Operator läuft. Der Encounter Director behandelt das wie die bisherige Relaisverteidigung (Threat-Anteil, Vorrang der Verteidigung). Eigene Druckprofile je Stufe folgen mit 8.4B.
- **Nach den Hauptzielen** nehmen gestufte Ziele weiter **E** an (etwa optionale Ziele).

## Missionsstrukturen

`MissionStructures` (`apps/server/src/mission/MissionStructures.ts`) führt die Strukturen aller gestuften Ziele: Lebenspunkte, Zustand `INTACT`, `DAMAGED` oder `DISABLED` und `exposed`. Exponiert ist eine Struktur, solange ihr Uplink läuft. Nur dann greift der Schwarm sie an:

- Jede Struktur bietet vier Angriffspunkte knapp vor ihrer Oberfläche, wie die Albatross-Düsen.
- Gegner ohne Operator-Ziel nehmen eine exponierte Struktur in 30 m Umkreis als Ersatzziel, wenn sie näher liegt als Schiff oder Convicts.
- Kasten mit Fahrzeugzielen (Durchbruchskäfer) verlassen ihren Operator für die Struktur, sobald sie näher liegt, mit derselben Hysterese wie beim Düsenangriff.

Treffer der Operator und Granaten beschädigen Strukturen nicht. Die Kollision der Anlage kommt mit ihren Bauplänen in 8.4B.

## Tragegegenstände

`CarrySystem` (`apps/server/src/mission/CarryItems.ts`) führt Brennstoffzelle, Thermitladung, Datenkern und Flugschreiber. Ein Operator trägt höchstens einen Gegenstand (`PlayerState.carry`).

| Regel | Umsetzung |
| --- | --- |
| Tempo 75 %, kein Sprint, kein Hechtsprung, kein Rutschen | `carryMobility` und `carryInput`, gleich in Server und Client-Prediction |
| Nur die Sekundärwaffe (Entscheidung 28.11.2026) | Die Waffe wechselt von selbst. Primärwaffe und Granate sind gesperrt, Stim und Kolbenstoß bleiben. |
| **E** | ohne Gegenstand: aufnehmen (1,8 m) · mit Gegenstand: an einer passenden Aufgabe abgeben oder bedienen, in der Albatross-Kabine oder am Rettungsseil die Extraktion, sonst ablegen |
| Tod oder Verbindungsabbruch | Der Gegenstand liegt an der Position des Operators. |

Reihenfolge von **E** im Einsatz: Nachschubcontainer → Gegenstand eines Points of Interest → Tragegegenstand → Ziele → Extraktion.

## Netzwerk und Darstellung

| Feld | Inhalt |
| --- | --- |
| `ObjectiveSnapshot.stage`, `tasks` | Laufende Stufe und ihre Teilaufgaben mit Zustand, Fortschritt, Endtick, Haltezeit (`channel`), Pause, Überlastpunkt und Sync-Fenster |
| `MissionSnapshot.structures` | Strukturen, nur wenn die Mission welche hat |
| `MissionSnapshot.carryItems` | Gegenstände am Boden und getragene mit Träger |
| `PlayerState.carry` | Getragener Gegenstand (20 Hz, Grundlage der Prediction) |
| Ereignisse | `ObjectiveStageStarted`, `StructureDisabled`, `StructureRepaired`, `CarryItemDelivered` |

Ältere Clients ignorieren die optionalen Felder. Im Client zeigen `apps/client/src/ui/objectiveStages.ts` den Hinweis an **E**, die Teilaufgaben im TAB-Overlay und dringende Zeilen ohne TAB (laufender Uplink mit Integrität, Ausfall, getragener Gegenstand). `CarryItemsView` zeichnet die Gegenstände: am Boden mit Lichtsäule in ihrer Farbe, getragen am Rücken. Marker zeigen Gegenstände am Boden bis 160 m.

## Testgelände

`STAGE_TESTFIELD` (`mission.stage_testfield`) ist eine Relaisstation am Ort von Alpha mit allen Bausteinen außer `hold` und `destroy`: Diagnose, dann Schaltkasten, Brennstoffzelle und Ausrichtung, dann Uplink mit zwei Überlastpunkten. Es steht im Missionsregister, aber auf keiner Planetenliste.

```bash
FREEFALL_MISSION_DEBUG=1 FREEFALL_STAGE_TESTFIELD=1 npm run dev
```

Der lokale Debug-Raum startet dann das Testgelände. Mit „Direkt landen“ im Debug-Menü beginnt der Einsatz. Die Anlage hat noch keine Modelle, die Punkte zeigen nur Marker und Hinweise.

## Prüfung

- `apps/server/test/objective-stages.test.ts`: Stufenfolge, Haltezeit und Abbruch, Sync-Fenster allein und im Trupp, Lieferung, Uplink mit Zone, Überlast, Ausfall, Rasten und Reparatur, Dauer nach Schwierigkeit, Nestziel, Debug-Abschluss, Trage-Regeln im Einsatz (Tempo, Sprint, Waffe, Ablegen, Tod) und der Durchbruchskäfer am exponierten Mast.
- `scripts/playtest-stages.mjs [Ausgabe]`: spielt das Testgelände im Browser durch und nimmt Hinweise, Overlay, Gegenstand am Boden und am Rücken, Haltezeit, Uplink, Ausfall und Reparatur auf.
