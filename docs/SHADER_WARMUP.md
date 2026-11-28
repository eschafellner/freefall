# Shader-Vorkompilierung vor dem Drop

Stand 27. November 2026. Beim allerersten Missionsstart ruckelte das Bild für einige Sekunden, ab dem zweiten Einsatz derselben Sitzung kaum noch.

## Ursache

three.js kompiliert ein Shaderprogramm erst, wenn ein Material zum ersten Mal gezeichnet wird, und hält dafür das Bild an. Der Planet wird schon bei der Auftragswahl auf dem Carrier gebaut, ist aber bis zur Bremsphase des Drops unsichtbar. In dem Frame, in dem die Bremsphase die Oberfläche zeigt, kamen deshalb rund 25 Programme auf einmal: Gelände, Felsen, Rinde, Kriegsspuren, Mittelobjekte, Bodendetails, fremdes Leben, Himmel und die Schattenvarianten dieser Objekte. In den Sekunden danach folgten weitere, sobald Objekte näher kamen, insgesamt 34 in der Bremsphase.

Ein Programm hängt nicht nur am Material, sondern auch am Szenenzustand beim Zeichnen: sichtbare Lichter, Nebel, `scene.environment` und ob in ein Render-Target gezeichnet wird (Tone-Mapping und Farbraum). Der Carrier hat eigene Lichter und rendert auf Mittel und Hoch über den Bloom-Composer. Drop und Planet haben weder die Carrier-Lichter noch den Bloom und verwenden den Planetenhimmel als Umgebung. Darum entstehen auch für Operator, Albatross und Convicts neue Programme, obwohl sie an Bord längst sichtbar waren.

Im zweiten Einsatz werden dieselben Programme neu gelinkt, weil die Materialien des ersten Planeten beim Aufräumen entsorgt werden. Chrome hält die übersetzten Programme aber im Speicher, daher geht das deutlich schneller.

## Lösung

`ShaderWarmup` (`apps/client/src/rendering/ShaderWarmup.ts`) kompiliert die Programme vor, sobald ein Auftrag geplant ist (`planId` im Missionssnapshot). Die leere Platzhalterwelt des Carriers ohne Auftrag wird nicht vorbereitet. `ArenaView.prepareMission` stellt zwei Zustände in die Warteschlange:

- **Drop:** alles außer Carrier und Planet, ohne Carrier-Lichter, mit dem Render-Target des Decks (Composer bei FXAA oder Carrier-Bloom).
- **Oberfläche:** alles außer Carrier und Drop-Kulisse, mit dem Planetenhimmel als Umgebung (`Lighting.surfaceEnvironment` baut ihn vorab) und dem Composer nur bei FXAA. Dazu kommen die Tiefenprogramme des Schattenpasses, nachgebildet wie in `WebGLShadowMap.getDepthMaterial`: Seite gespiegelt, Map und AlphaTest übernommen, ohne Nebel und in ein Render-Target.

Kompiliert wird an Stellvertreterobjekten gleicher Art (Instancing, Instanzfarben, Skinning, Geometrieattribute) mit dem echten Material. `ArenaView.draw` ruft pro Frame einen Schritt auf. Ein Schritt übergibt dem Treiber höchstens zwei neue Programme oder rechnet 4 ms. Die nächsten folgen erst, wenn `KHR_parallel_shader_compile` die vorigen als fertig meldet. Während des Schritts sind die Carrier-Lichter ausgeblendet.

Gefundene Fallstricke:

- **Warteschlange:** Ohne Taktung staute sich alles beim Treiber, und der nächste synchrone GL-Aufruf der Seite wartete darauf. Das war in der Messung ein Programm, das der Carrier zum ersten Mal brauchte: 0,56 s Stillstand bei der Auftragswahl.
- **Unbeleuchtete Materialien mit Programm:** three.js wechselt ihr Programm nicht, wenn sich nur die Lichter ändern. Würden sie selbst vorkompiliert, bekäme der Carrier im nächsten Frame ein noch unfertiges Programm. Solche Materialien werden über eine Kopie kompiliert, die das Programm in den gemeinsamen Cache legt. Materialien mit eigenem `onBeforeCompile` werden nicht kopiert, weil ihr Hook Referenzen auf Uniforms festhalten kann. Beleuchtete Materialien kehren von selbst zum Carrier-Programm zurück.
- **Lichtzustand:** three.js rendert die Schattenkarte vor dem Licht-Setup des Frames. Nach jedem Schritt setzt `settleLights` den Zustand auf die sichtbaren Lichter zurück, sonst zeichnet der nächste Schattenpass mit dem Zustand des Schritts.
- **LOD-Stapel:** Felsen und Mittelobjekte schalten `castShadow` erst in der Nähe ein. Für die Schattenvarianten zählen deshalb auch Objekte mit `receiveShadow`.
- Qualitätswechsel und Kontextverlust stoßen die Vorbereitung erneut an, ein neuer Auftrag verwirft die alte Warteschlange.

## Messung

`scripts/perf-mission-start.mjs` spielt Titel, Carrier, Auftragswahl, Drop, Landung und 20 s am Boden durch und protokolliert je Frame die Dauer, neu gelinkte Programme (mit Shadernamen), synchrones Warten auf den GPU-Prozess sowie Textur- und Puffer-Uploads. Jeder weitere Planet in der Liste ist ein weiterer Einsatz im selben Tab.

```bash
npm run build -w @freefall/shared
PLAYWRIGHT_MODULE=… node --conditions=development scripts/perf-mission-start.mjs out.json green-plains,green-plains high
```

Kalter Start: frisches Profil, Chromes GPU-Programmcache auf der Platte und Mesas Shader-Cache sind aus. Das Titelvideo wird blockiert, weil es den GPU-Prozess im Headless-Betrieb mit ANGLE/GL zum Absturz bringt. Nach dem Kontextverlust kompiliert three.js alles noch einmal, das hatte die ersten Messungen verfälscht.

Chromium 153, ANGLE/OpenGL auf Radeon RX 9070 XT (Mesa radeonsi), Qualität Hoch, Grüne Ebene, 1.600 × 900. „Über 60 Hz“ summiert die Zeit, die Frames länger als 16,7 ms dauerten.

| Abschnitt | Neue Programme vorher / nachher | Frames über 25 ms | Längster Frame | Über 60 Hz |
| --- | ---: | ---: | ---: | ---: |
| Auftragswahl, 1. Einsatz | 1 / 61 | 2 / 2 | 417 / 400 ms | 425 / 408 ms |
| Verriegeln bis Eintritt, 1. Einsatz | 8 / 0 | 1 / 0 | 33 / 17 ms | 34 / 18 ms |
| Bremsphase, 1. Einsatz | 34 / 1 | 5 / 1 | 383 / 33 ms | 689 / 25 ms |
| Aufsetzen und 20 s am Boden, 1. Einsatz | 5 / 0 | 0 / 0 | 17 / 17 ms | 34 / 36 ms |
| Bremsphase, 2. Einsatz | 29 / 1 | 2 / 1 | 100 / 33 ms | 141 / 24 ms |

Die rund 400 ms bei der Auftragswahl sind der unveränderte CPU-Aufbau der Welt im Netzwerk-Handler. Die vorgezogenen Programme verteilen sich danach über etwa 1,5 s, ohne dass ein Frame länger als 33 ms dauert.

Stichproben in anderen Stufen: Mittel (Wald, danach Wüste) mit 2 Programmen und höchstens 33 ms in der Bremsphase. Niedrig (Eis) mit einem Programm in der Bremsphase und keinem Frame über 16,8 ms zwischen Verriegeln und 20 s am Boden.

Auf diesem Rechner kostet ein Programm etwa 10–20 ms. Unter Windows übersetzt ANGLE jedes Programm nach HLSL und kompiliert es mit Direct3D, das dauert ein Mehrfaches. Dort dürften aus den gemessenen 0,7 s mehrere Sekunden Ruckeln werden, was zur Beobachtung im Spiel passt. Gemessen ist das nicht.

## Was bleibt

- Den Himmelshintergrund rechnet three.js beim ersten Bild der Oberfläche in eine Würfeltextur um (`CubemapFromEquirect`): ein kleines Programm, ein Frame mit 33 ms.
- Objekte, die erst später entstehen, kompilieren weiter beim ersten Zeichnen. Beispiele sind die Wetterpartikel (Wüste: ein Programm beim Aufsetzen) und später erscheinende Effekte.
- Der CPU-Aufbau des Planeten bei der Auftragswahl (rund 0,25–0,4 s in einem Frame) ist unverändert. Er ließe sich auf mehrere Frames verteilen.
