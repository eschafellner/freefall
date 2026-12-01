# Planetengrafik (01.12.2026)

Überarbeitung der vier Biome: Texturauflösung, Points of Interest, Missionsziele, Fundstücke, Sichtweiten und fliegende
Planetenbewohner. Alles läuft nur im Client; Server, Kollider, Welt-IDs und Missionspläne sind unverändert.

## Gelände

- **Texturkacheln** (`PlanetMaterials.ts`): Geländeschichten 512 × 512 statt 256 × 256 auf Mittel und Hoch, Fels-, Eis- und
  Rindenkacheln 256 statt 128. Niedrig bleibt bei 256. Die feinste Körnung behält ihre Größe in Metern, das Relief seine
  Steigung (`base` 256 bzw. 128): der Boden sieht aus wie vorher, nur schärfer (Eisrisse, Sandkörnung, Moos).
- **Vorberechnung**: Die Kacheln hängen nur von Oberfläche und Größe ab. `prewarmPlanetTiles` rechnet sie nach dem Start
  in Leerlaufzeit (wenige Zeilen je Slot) und hält sie für alle weiteren Einsätze; die Auftragswahl findet sie fertig vor.
- **Filterung**: Anisotropie 2 / 4 / 8 je Stufe (vorher fest 4). Nahoktave bis 44 m statt 34 m.
- **Nadelbäume** (`Conifer.ts`): 14 Etagen mit 7 Ästen statt 11 × 6, weiche Nadelnormalen (Kegel statt harte Facetten),
  innere Nadeln dunkler.

## Sichtweiten (`GraphicsQuality.ts`)

| | Niedrig | Mittel | Hoch |
| --- | ---: | ---: | ---: |
| Bodendetails (Gras, Steine) | 34 m (26) | 68 m (48) | 95 m (66) |
| Mid-Props | 76 m (58) | 135 m (92) | 190 m (125) |
| Kriegsspuren (1,35 × Mid-Props) | 103 m | 182 m | 257 m |
| Fels- und Kronen-Nahmodell | 60 m (45) | 105 m (69) | 150 m (92) |
| Geländetextur-Detail | 72 m (52) | 150 m (100) | 215 m (142) |
| Gelände-Nahnetz | 115 m (105) | 175 m (140) | 240 m (140) |
| Gegner Nah-/Fernmodell | 14 / 36 m | 26 / 62 m | 40 / 90 m |
| Kies / Buschwerk (Dev' Ault) | 17 / 0 m | 32 / 28 m | 55 / 62 m |

In Klammern die alten Werte. Nahfelsen werfen Schatten bis 75 % der Nahmodell-Distanz.

## Points of Interest (`PointsOfInterestView.ts`)

Bausteine:
- `PropSculpt.ts`: `Sculpt` sammelt Baugruppen aus `ModelParts` (gebevelte Kisten, Röhren, Ovale, Kuppeln, Segmente) in
  eigenen Rahmen und führt sie je Materialkanal zu einem Mesh zusammen (Lack, Metall, Stoff, Beton, Holz, organisch,
  Stein, Glas). Jeder Kanal hat die Gebrauchsspuren aus `SurfaceWear`, Leuchtteile laufen über das `surface`-Attribut.
  Ein PoI kostet so 6–13 Draw Calls. `roundedBox` teilt wiederkehrende Formen (Sandsäcke).
- `OperatorCorpse.ts`: Gefallene tragen die echten Rüstungen (Garderobe der Operator und Convicts), auf der CPU in eine von
  vier Posen gebacken (an den Fels gelehnt, Rückenlage, Bauchlage, gekrümmt). Keine Skelette zur Laufzeit.
- `SmokeColumns.ts`: Rauchsäulen aus einer Punktwolke mit Nebel, über Wracks, Feuerstellen und Glutnestern.
- Brandflecken, Flecken und Ascheringe sind Decals, die dem Gelände folgen.

Je Typ:
| Typ | Neu |
| --- | --- |
| Gefallener Operator | Gebackener Operator in mittlerer Rüstung am Felsen, Kestrel daneben, Rucksack, Magazine, rauchende Signalfackel, Hülsen |
| Außenposten | Mauern aus Segmenten mit Bruchkante, Fensteröffnung und Bewehrungseisen, verschobene Bodenplatten, eingestürzte Decke, Türrahmen mit Schild, Schutthaufen |
| Albatross-Wrack | Rumpf mit Fugen, Cockpitrahmen mit Glas, halb offene Rampe, aufgerissene Flanke mit Spanten und Kabeln, Triebwerksgondel, abgerissene Düse, Glutnester, drei Rauchsäulen |
| Gefallene Convicts | Drei gebackene Convicts in verschiedenen Ausrüstungen, Fußfesseln mit Kette |
| Schützengraben | Laufroste, Verschalungspfosten, Wellblech-Unterstand, Stacheldrahtrollen, Gefallener in schwerer Rüstung, Helm auf Pfahl |
| Abwurfkapsel | Gedrehter Rumpf mit Flossen und Ringen, Hitzeschild, Sitz im Einstieg, Kraterrand, abgesprengte Luke, Rauch |
| Feldlager | Satteldachzelte mit Gestänge und Abspannung, Feuerstelle mit Steinring, Dreibein und Rauch, Funktisch mit Laterne, Stuhl, Kistenstapel, Kanister, Antennenmast |
| Ausgebranntes Nest | Verkohlte Chitinhügel, abgebrochene Röhren, aufgeplatzte Brutsäcke, tote Schwarmkörper, glimmende Harzadern, Rauch |
| Vermessungsbohrung | Gitterbohrturm mit Streben, Gestänge und Antrieb, Kabeltrommel, Tank auf Sätteln mit Ventilen, Bohrkernkisten |
| Geschützstellung | Lafette mit Drehkranz und Schild, zwei Rohre (eins geknickt), Munitionsgurt, Kisten, große Hülsen, Rauch |
| Relaistrümmer | Umgestürzter Gittermast mit Diagonalen, Fundament mit Stumpf, aufgerissener Schaltschrank mit Platinen, Schüssel, Kabel |
| Monolith | Gestufter fünfeckiger Obsidian mit Rillen und leuchtenden Fugen, schwebender Deckstein, schwebende Splitter, Leuchtring |

## Fundstücke (`PickupModels.ts`)

Gewebeprobe (Biokanister mit Glasröhre, Gewebeklumpen, Käfig, Statuslicht), Gesteinsprobe (Bohrkernkoffer mit drei
geschichteten Kernen), Artefakt (zerbrochener Sockel mit Leuchtrillen, schwebender gedrehter Kristall, Splitter),
Einsatzmarke (offenes Etui mit Orden und Band, dünner Lichtstrahl), Munitionsbox (Kiste mit Griff, Riegel und Magazinen),
Erste-Hilfe-Kasten (Koffer mit Kreuz, Gummiecken, zwei Injektoren), Granatenkiste (Holzkiste mit Seilgriffen, vier
Granaten). Proben haben einen weichen Lichtfleck am Boden in ihrer Farbe.

## Missionsziele

- **Relaisstation** (`RelayStationView.ts`): Turm verjüngt mit Diagonalen, Steigleiter mit Rückenschutz, Plattform,
  Antennen, Richtfunkschüssel, Kabelbündel, Warnbänder; Generator mit Kühlrippen, Kufen, Auspuff und Steckplatz; Konsole
  mit Pult, Tasten und Antenne; Schaltschränke mit Tür, Schlitzen und Schildern; Richtantennen als Parabol auf
  Schwenkkopf; Sandsäcke als Kissen. Lampe, Bildschirm und Überlastanzeige verhalten sich wie vorher.
- **Codekarten-Fundorte**: gebackener Gefallener bzw. Satteldachzelt mit Kisten und Tisch.
- **Tragegegenstände** (`CarryItemsView.ts`): Brennstoffzelle mit Sichtfenstern auf den Kern, Thermitladung mit Zünder,
  Datenkern im Käfig, Flugschreiber mit Bake, Codekarte mit Leiterbahnen; die Lichtsäule blendet nach oben aus.

## Fliegende Bewohner

Siehe [BIOME_LIFE_AND_SKY](BIOME_LIFE_AND_SKY.md): `Creatures.ts` baut glatte Körper mit Augen, Gliedmaßen und Flossen
(Körper 1.700–3.100 Dreiecke je Art, instanziert), Rochen schlagen wellenförmig, Vierflügler haben durchscheinende Flügel.

## Korrekturen nach dem ersten Test (01.12.2026)

- **Leuchtspuren** beginnen an der Mündung der gerenderten Waffe (`VisualEffectsManager.add`, Mündung aus dem Pose-Frame des
  Schusses; eigene, schon vorhergesagte Schüsse über `Agents.muzzleOf`). Vorher begannen sie am Mündungspunkt des Servers,
  der in der Schulterkamera 40–60 px rechts der Waffe Richtung Bildmitte lag. Ausnahmen: ein direkt an der Mündung
  blockierter Schuss (keine Spur) und ein Modell, das über 2,5 m vom Serverpunkt entfernt steht.
- **Lichtstrahlen** (`GodRays.ts`) nehmen nur noch offenen Himmel als Quelle: Solange der Pass läuft, schreibt der Himmel
  Alpha 0 (`Lighting.markOpenSky`), alles davor Alpha 1; der Pass setzt Alpha wieder auf 1. Lampen im Albatross, helle
  Rümpfe und sonniger Boden werfen keine Strahlen mehr, Geometrie verdeckt sie.
- **Relaisstation**: Richtantennen sitzen mit der Schüsselrückseite in einer Gabel, Speisehorn auf der Achse
  (`dishGeometry`, Scheitel am Ursprung); Konsolenantenne an einer Halterung an der Seitenwand; Mastspitze mit Geländer,
  Yagi-Antenne auf eigenem Träger und Richtfunkschüssel am Ausleger.
- **Fundstücke an PoI**: `PointsOfInterestView` rastert die Höhe der PoI-Teile (20 cm) und legt einen Gegenstand auf
  flache Teile (bis 45 cm) oder bis 1,3 m daneben, wenn er in einem höheren Teil stecken würde (Aufnahmereichweite 1,8 m).
- **Rumpfwrack** (Kriegsspur `hull-wreck`): die halbe Röhre hat eine Innenhaut und ist von beiden Seiten geschlossen; die
  Prop-Kanäle von `PropSculpt` sind zweiseitig (Schüsseln, Planen, offene Röhren).

## Quickwins: Kantenglättung, Schärfe, Bodennebel (01.12.2026)

- **MSAA statt FXAA** (`GraphicsQuality.msaa`): Mittel und Hoch zeichnen die Oberfläche über den Composer mit 4-fach
  multigesampeltem Szenenpuffer (HalfFloat). Kanten von Masten, Zäunen, Ästen und Gräsern bleiben glatt, ohne das Bild
  weichzuzeichnen. FXAA ist auf allen Stufen aus; Niedrig zeichnet weiter direkt ohne Composer.
- **Nachschärfen** (`Sharpen.ts`, kontrastadaptiv nach AMD CAS, nach dem Tone Mapping): Mittel 0,2, Hoch 0,3. Bringt die
  feine Bodenkörnung der 512er-Kacheln zurück, ohne Säume an harten Kanten.
- **Lichtstrahlen und Nacht-Bloom** bleiben Hoch vorbehalten (`surfaceGlow`), obwohl Mittel jetzt auch den Composer nutzt.
- **Anisotrope Filterung** auf Hoch 16 (vorher 8, gekappt an der Hardware).
- **Bodennebel in Senken** (`environment/ValleyFog.ts`): Die globalen Nebel-Chunks von three.js bekommen eine Höhenschicht.
  Unter Talboden (20. Perzentil der Geländehöhe) plus 4–8 m (je Biom) verdichtet sich der Dunst mit der Entfernung. Stärke
  nach Tageszeit (Dämmerung bis 0,62, Tag 0,14, Nacht 0,4) mal Biom (Ebene 1, Wald 0,95, Eis 0,75, Wüste 0,55) und
  Bewölkung. Alle Materialien teilen einen Uniform (`FOG_VALLEY`, ein einfaches Objekt, das `UniformsUtils.clone` nicht
  kopiert); Materialien ohne ihn (Stärke 0) bleiben unverändert. Das Gelände rechnet den Term in seinem eigenen Dunst mit.

- **Farbabstimmung je Biom** (`ToneMapping.ts`, `BIOME_GRADES`): nach der ACES-Kurve im vorhandenen Tone Mapping (direkter
  Pfad und OutputPass) eine Teiltönung von Lichtern und Schatten, Sättigung und eine leichte S-Kurve. Eis kühl und klar (blaue
  Schatten, etwas blasser), Wüste warm (Amberlichter, Ockerschatten, mehr Kontrast), Wald goldenes Licht und grünlicher
  Schatten, Ebene frisch (warmes Licht, kühler Schatten). Nachts wirkt die Hälfte, auf dem Carrier nichts; Wechsel blendet in
  etwa einer Sekunde über. Ein gemeinsamer Uniform für alle Programme; der Nebel des direkten Pfads bekommt dieselbe Tönung
  (`gradeDisplay`). Kosten: einige Rechenoperationen je Pixel, nicht messbar.

Kosten (RX 9070 XT, 1280 × 720, GPU je Bild): Mittel 0,3–0,4 → 0,5–0,6 ms, Hoch 0,4–0,6 → 0,7–1,0 ms. Missionsstart: keine
neuen Shaderprogramme in Bremsphase und Landung auf Hoch; auf Mittel wie bisher eines.

## Messungen

Chromium, ANGLE/OpenGL, RX 9070 XT, Hoch, 1280 × 720 (`scripts/playtest-planet-detail.mjs`, F2-Telemetrie):
GPU 0,4–0,8 ms, CPU 3–6 ms je Bild auf allen vier Biomen; 60 FPS. Missionsstart (`scripts/perf-mission-start.mjs`):
keine neuen Shaderprogramme in Bremsphase und Landung. Die Auftragswahl baut die Welt in einem Frame auf: erster Einsatz
~0,67 s längster Frame (vorher ~0,4 s, die Tiles kommen aus der Vorberechnung, der Rest sind die detaillierteren PoI,
Relais und Gefallenen), zweiter Einsatz ~0,48 s.

## Prüfung

- `apps/client/test/planet-detail.test.ts`: Kreaturen (endlich, Attribute, Budget), gebackene Gefallene (am Boden, ohne
  Skin-Attribute), Sculpt (ein Mesh je Kanal, geteilte Formen), Kachelgrößen und Sichtweiten je Stufe.
- Sichtprüfung: `scripts/playtest-planet-detail.mjs [out] [planets]` (Weitblick, Boden, drei PoI, Fundstücke, Relais,
  Himmel; `DETAIL_PERF=1` für GPU-Zeiten, `DETAIL_ONLY_GROUND=1` für den Bodenvergleich, `DETAIL_FIRE=1` Feuerstoß,
  `DETAIL_DAWN=1` Sonnenaufgang aus dem Albatross, `DETAIL_ONLY_FIRE=1` nur diese beiden).
- `weapon-vfx.test.ts`: Leuchtspur verlässt die gerenderte Mündung, blockierte Schüsse und weit entfernte Modelle nicht.
