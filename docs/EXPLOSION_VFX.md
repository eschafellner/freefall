# Explosionsdarstellung

`ArenaView` startet den Effekt beim Empfang der bestätigten Detonation. `GrenadeView` baut ihn aus gepoolten, instanzierten Schichten auf. Alle Zufallswerte hängen deterministisch an der Granaten-ID.

## Ablauf (Stand 2026-11-30)

| Zeit | Schicht | Wirkung |
|---|---|---|
| 0–0,12 s | Halo | Weiter, schwacher Lichthof, der die Luft kurz aufhellt |
| 0–0,3 s | Kernblitz | Weißglühender Kern, erster Feuerstoß, Glutschicht (HDR-Farben, die Tonemapping Richtung Weiß zieht) |
| 0–0,36 s | Flammenzungen | Gestreckte Flammen schießen flach und schräg nach außen; ihre Längsachse folgt der Richtung auf dem Bildschirm |
| 0–1,1 s | Feuerball | Mehrere Flammenballen mit turbulenter Flammenmaske platzen aus dem Kern, steigen mit Auftrieb immer schneller und kühlen von Weiß über Gelb und Orange zu dunklem Rot ab |
| 0–0,4 s | Splitterstrahlen | Schnelle, glühende Splitter rasen bis an den Explosionsradius |
| 0–1,8 s | Glutsplitter | Langsamere glühende Bruchstücke auf ballistischen Bögen mit Luftwiderstand; Bewegungsunschärfe als Streifen, Abkühlen von Weiß zu Rot; jedes dritte zieht eine dünne Rauchspur; sie verlöschen am Boden |
| 0,1–2,6 s | Nachbrennen | Kleine flackernde Flammen im Krater (nur bei Bodendetonationen) |
| 0–0,6 s | Licht | Schattenloses Punktlicht: Spitze mit dem Blitz, danach flackernd orange vom Feuerball getragen |
| 0–1,55 s | Druckwelle | Staubring bis genau zum Explosionsradius (Wirkungsfläche lesbar) |
| bis 4,2 s | Rauch, Staub, Auswurf | Dunkle Rauchsäule mit Wind, Staubkuppel, Ringstaub, Erdbrocken und Materialprofil |
| bis 18 s | Brandfleck | Rußfleck am Boden |

## Qualitätsstufen

`GraphicsQuality`: `explosionFire` (Flammenballen; Zungen und Nachbrennen leiten sich daraus ab), `explosionSparks` (Glutsplitter), `explosionShards` (Splitterstrahlen), `explosionLight` (LOW: kein Licht). Ferne (> 32 m) und `Reduzierte Bewegung` halbieren die Dichte.

## Barrierefreiheit

`Mündungs- und Explosionsblitze` skaliert Halo, Kernblitz und Licht vollständig und das Feuer bis auf 45 %. `Reduzierte Bewegung` dämpft Feuer und Blitz, halbiert die Sekundärdichte und unterdrückt den Lichtstoß. Direkt an der Kamera wird das Feuer abgeblendet.

[Materialprofile](BIOME_EXPLOSION_EFFECTS.md) · [Pools und Limits](COMBAT_VFX_POOLING.md)
