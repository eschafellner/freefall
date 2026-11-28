# Oberflächen- und Bewegungsaudio

Die Materialzuordnung liest dieselben Gewichte aus `PlanetSurfaces.surfaceSample`, die Freefall für das sichtbare Gelände verwendet. Sie nimmt die dominante Schicht anhand von Terrainhöhe, -neigung und Weltseed. Schneeschichten verwenden zwei Klanggruppen für Schnee und Eis. Sand bleibt von verdichtetem Boden und Kies unterscheidbar. Das grüne Profil verwendet Gras, Erde und Fels, der Wald primär Blattstreu und Fels. Legacy-Terrain und der Träger nutzen die harte Materialfamilie.

`MovementAudio` sammelt nur plausible, gerenderte Bewegung je Operator und Leben. Dive-Start, Slide und Get-Up nehmen den bestehenden Posture-Wechsel als Ereignis. Dive-Landungen werden einmal pro bestätigtem `landedDive` ausgelöst und verwenden eine tiefer und lauter abgespielte Materialvariante. Prone und Supine nutzen die tatsächliche Bewegung auf dem Boden. Sprünge durch Spawn, alte Landungen beim Reconnect und Stillstand erzeugen keine Schrittserie.

## Schrittrhythmus und Variation (2026-11-28)

Bisher löste ein fester Wegabstand (0,80 m Gehen, 1,14 m Sprint) die Schritte aus. Bei 5,8 m/s ergab das zusammen mit der 0,15-s-Sperre einen starren Takt von rund 6,7 Schritten pro Sekunde mit fast gleichem Klang, also einen Maschinengewehr-Effekt. Jetzt folgt der Takt dem Gangmodell der Beinanimation (`rendering/characters/Gait.ts`, gemeinsam mit `CharacterAnimation`). Pro Beinzyklus gibt es zwei Bodenkontakte, die Geschwindigkeit wird aus der geglätteten tatsächlichen Bewegung bestimmt.

| Gangart | Geschwindigkeit | Kontakte/s vorher | Kontakte/s jetzt |
| --- | --- | --- | --- |
| Hocke | 3,2 m/s | ≈ 5,9 | ≈ 2,6 |
| Gehen/Laufen | 5,8 m/s | ≈ 6,7 | ≈ 3,2 |
| Sprint | 9,2 m/s | ≈ 6,7 | ≈ 4,0 |
| Kriechen | 1,2–1,5 m/s | ≈ 2,9 | ≈ 1,6–1,9 |

`footfall()` variiert jeden Kontakt einzeln:

- Auftrittskraft: dreieckig verteilt etwa ±1,8 dB. Rund 12 % der Schritte sind weichere Aufsätze mit etwa −2,4 dB.
- Klangfarbe: ein Tiefpass pro Schritt. Kräftige Schritte klingen heller, weiche dumpfer. Die Bereiche sind Gehen 4,8–12,5 kHz, Sprint 6,5–16 kHz, Hocke 2,6–6,5 kHz und Kriechen 2,0–5,2 kHz.
- Tonhöhe: ±4 %.
- Timing: rund ±3 % Standardabweichung je Schrittabstand, höchstens ±9 %.
- Links/rechts: Ein fester Wert je Operator (aus der ID) unterscheidet beide Füße leicht in Pegel (±5 %), Tonhöhe (±1,2 %) und Schrittlänge (±2 %).
- Takes: Vier Takes je Material wie bisher, ohne direkte Wiederholung.

Die Standardlautstärke der Schritte liegt bei `FOOTSTEP_GAIN` = 70 % der bisherigen Pegel. Das ergibt Gehen 0,385, Sprint 0,483, Hocke 0,273 und Kriechen 0,203. Landungen und Haltungswechsel behalten ihre Pegel. Die Regler in den Audio-Einstellungen bleiben unverändert. Im Audio-Test spielen „Gehen spielen“ und „Sprinten spielen“ je zwölf Schritte mit Spieltakt und Variation auf der gewählten Oberfläche.

Der Operator hört das eigene Foley direkt. Remote-Foley nutzt die interpolierte Position und den 3D-Panner. Die Bewegung bleibt kosmetisch.
