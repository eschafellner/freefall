# Tag-Nacht-Wechsel

Auf generierten Planeten läuft eine Ortszeit. **2 Minuten Echtzeit entsprechen einer Spielstunde, ein Tag dauert 48 Minuten.** Sonnenaufgang ist um 06:00, Mittag um 12:00, Sonnenuntergang um 18:00. Volle Nacht herrscht etwa von 19:40 bis 04:20.

## Einsatzbeginn

Die Missionskonsole bietet statt einer festen Tageszeit einen **Einsatzbeginn**. Von dort läuft der Tag weiter. Ein Plan ohne Feld beginnt um 10:00 (`day`). Ein explizites Preset beeinflusst wie bisher den Plan-Hash und lässt Weltidentität, Geometrie, Objectives und Balance unverändert.

| Preset | Start | Verlauf |
| --- | --- | --- |
| `dawn` · Morgendämmerung | 05:15 | Blaue Stunde, nach rund 90 s Sonnenaufgang |
| `day` · Tag | 10:00 | Mittag nach 4 min, Sonnenuntergang nach 16 min |
| `overcast-day` · Bedeckter Tag | 11:00 | Wie `day`, zusätzlich den ganzen Einsatz über eine graue Decke: weiche Sonne, mehr Fülllicht, nachts kaum Sterne |
| `dusk` · Abenddämmerung | 17:00 | Goldene Stunde, Sonnenuntergang nach 2 min, Nacht nach rund 5 min |
| `night` · Nacht | 22:00 | Mondnacht, Morgendämmerung nach rund 13 min |

## Uhr und Netz

`AtmosphereState` trägt `clockHour` und `clockTick`: Die Ortszeit `clockHour` galt bei `clockTick`. `missionHour(state, tick)` in `PlanetWeather.ts` rechnet daraus die Uhrzeit. Server und Client nutzen denselben Zustand und denselben Missionstick. Der Wechsel erzeugt deshalb keinen laufenden Netzverkehr. Die Wetterversion ist dafür auf 2 gestiegen. Der Debug-Befehl `time:HH` oder `time:HH:MM` (Debug-Raum, Feld „Testuhrzeit“) stellt die Uhr. Er erhöht die Revision, damit alle Clients den neuen Stand erhalten.

Die Ortszeit steht klein unter der Minimap und in der Tab-Einsatzinfo als „Ortszeit 21:40 · Nacht“.

## Himmelsmechanik (`DayCycle.ts`)

`SkyClock` bewegt die Sonne auf einem Großkreis um einen Himmelspol. Mittags steht sie genau an der Position des Biomprofils, um 06:00 und 18:00 am Horizont und um Mitternacht entsprechend tief darunter. Der Pol liegt auf der sonnenabgewandten Seite, die Mittagshöhe der Profile ergibt also eine Art Breitengrad. Damit dauert die goldene Stunde gut 2 Minuten.

- **Mitdrehend:** Hauptsonne, die Begleitsonnen der Wüste (ihre Richtungslichter gehen mit unter) und der Sternhimmel mit Galaxieband.
- **Feststehend:** Gasriese und Monde aus `celestial.bodies`. Sie werden vom echten Sonnenstand beleuchtet und zeigen deshalb Phasen. Der Ringplanet der Grünen Ebene steht nachts als Sichel am Himmel.
- **Nachtmond:** Jedes Biom hat einen eigenen Mond (`night.moon`) mit Höchststand um Mitternacht (`transit`) und Neigung zum Pol (`declination`). Er steht auf allen vier Welten von 20:00 bis 04:00 mindestens 9° hoch. Weil er der Sonne fast gegenübersteht, ist er nahezu voll.

## Lichtstimmung

`dayMood()` interpoliert stufenlos über die Sonnenhöhe (Sinus der Elevation) zwischen sechs Stützstellen: Nacht (−0,27), blaue Stunde (−0,13), Sonne gerade unter dem Horizont (−0,035), goldene Stunde (0,05), Vor- bzw. Nachmittag (0,18) und Tag (0,42). Morgens und abends gelten eigene Farben: morgens rosig-golden, abends tieforange mit indigofarbenem Zenit. Der Test stellt sicher, dass kein Wert springt.

In der Nachtstimmung kommen die Farben aus dem Nachtprofil des Bioms (`atmosphere.night` in `PlanetProfiles.ts`): Mondlicht, Fülllicht, Zenit, Horizont und Dunst, Wolken, Sterne, Galaxie, Polarlicht und Nachtbelichtung. In der blauen Stunde mischen sie sich schon ein.

| Biom | Nacht |
| --- | --- |
| Grüne Ebene | Silbriges Mondlicht auf blauem Gras, mondhelle Wolken, der Ringplanet als dunkle Sichel |
| Wüste | Klarer Himmel mit den meisten Sternen und kräftigem Galaxieband, kühles Licht auf warmem Sand |
| Eiswelt | Grünes Polarlicht mit feinen Strahlen und heller Unterkante; es färbt das Fülllicht leicht grün. Heller Mond auf Schnee |
| Wald | Grünliches Mondlicht, wenige Sterne, dunstiger Horizont, Leuchtsporen und Glühwürmchen |

**Nicht zu dunkel.** Nachts steigt die Belichtung (Faktor 1,28–1,45, „das Auge passt sich an“), das Hemisphärenlicht bleibt bei 84–95 % des Tagesprofils, nur blau gefärbt, und der Mond wirft Schatten. Die Tests verlangen zu jeder Stunde und auf jedem Planeten ein ausreichend helles Himmelslicht, ein Schattenlicht über dem Horizont, nachts Mondlicht mit mindestens 0,5 und sichtbare Sterne.

## Ein Schattenlicht für Sonne und Mond

Das gerichtete Licht mit Schattenkarte ist tags die Sonne und nachts der Mond. Es wechselt, wenn die Sonne 2,3° unter dem Horizont steht. Dann sind Sonne und Mond fast dunkel, und der Sprung der Schattenrichtung ist nicht zu sehen. Die Richtung ist auf Spielminuten gerastert (alle 2 s, 0,25°). Die Schattenkarte entsteht deshalb nicht in jedem Bild neu, sondern höchstens alle zwei Sekunden oder wie bisher beim Weiterrücken im 24-m-Raster. Das Licht steht nie flacher als ~7°, damit die Schattenkarte nicht zerfällt. Himmel und Sonnenscheibe nutzen die echte Höhe.

## Himmel (`Lighting.ts`)

- **Grundhimmel:** Der wolkenlose Verlauf ist mit 1024 × 512 doppelt so hoch aufgelöst wie zuvor. Der Sonnenhof wird pro Pixel im Shader berechnet: ein enger Hof und ein breites Vorwärtsstreulicht. Er wandert dadurch ohne Artefakte mit der Sonne. Die bisherige 512 × 256-Textur mit Wolken bleibt nur als Umgebungslicht (IBL).
- **Prozedurale Wolken:** Die Wolken entstehen pro Pixel im Shader (`CLOUD_GLSL`). Sie hängen also an keiner Auflösung und bleiben in jedem Bildschirmformat scharf. Der Blickstrahl trifft eine waagrechte Wolkendecke. Die Form stammt aus einer kachelbaren 256²-Rauschtextur mit Mipmaps: Wert-Rauschen für die Großform, zelluläres Rauschen für runde Quellformen und feines Rauschen für ausgefranste Ränder. Getrennt werden **Deckkraft** und **optische Dicke**. Die Dicke steigt im Inneren einer Wolke weiter und trägt das Relief.
- **Licht in den Wolken:** Zwei Schritte in Richtung Sonne (nachts Mond) schätzen ab, wie viel Licht durch die Wolke kommt (Beer-Lambert). Flanken, die zum Licht hin dünner werden, sind hell, dicke Kerne von unten dunkler. Dazu kommen der Powder-Effekt in dünnen Teilen, eine Vorwärtsstreuung und Silberränder nahe der Sonne. Bei tiefer Sonne glühen die Unterseiten zur Sonnenseite hin, auch kurz nach Sonnenuntergang. Ferne Wolken versinken im Horizontdunst. Nachts sind die Wolken mondbeschienen und verdecken Sterne und Mond.
- **Physikalischer Grundhimmel:** Über die Kuppel verteilt das Preetham/Perez-Modell Helligkeit und Farbe. Es bildet Rayleigh-Streuung und über die Trübung auch Mie-Streuung ab. Zur Sonne und zum Horizont hin wird der Himmel heller und weißer, gegenüber dunkler, und um eine tiefe Sonne entsteht ein goldgelber Verlauf. Das Modell ist auf die Zenitfarbe normiert, und sein Helligkeitsumfang ist gestaucht (Exponent 0,42, Faktor 0,35–2,2). So bleiben die Planetenfarben und die abgenommene Dämmerungsstimmung erhalten. Die Trübung steigt mit der Dunsthöhe des Bioms (Wüste am dunstigsten) und mit dem Wetterdunst. Nachts ist das Modell aus.
- **Bedeckung:** Das Biomprofil (`sky.cloudThreshold`) gibt die Grundbedeckung vor, etwa 15 % in der Wüste und 35 % auf der Grünen Ebene. Die Bewölkung des Wetters verdichtet sie bis auf rund 90 %. `overcast-day` hält mindestens 0,55. Bei klarem Wetter ziehen zusätzlich feine Zirren hoch am Himmel.
- **Bewegung:** Die Wolken ziehen mit dem Wind. Bei Reduced Motion stehen sie. Die Decke liegt in `CLOUD_DECK_HEIGHT` = 700 m Höhe: Wer sich bewegt, sieht sie leicht mitwandern.
- **Wolkenschatten am Boden** (`CloudShadows.ts`): Gelände, Felsen, Bäume, Bodendetails und mittelgroße Objekte lesen dieselbe Wolkenfunktion. Für jeden Bodenpunkt bestimmt der Shader den Punkt der Decke, der genau in Richtung des Schattenlichts liegt (tags Sonne, nachts Mond). Die Schatten gehören deshalb zu den sichtbaren Wolken, ziehen mit ihnen und werden bei tiefer Sonne lang gestreckt. Abgedunkelt wird nur das direkte Licht; bei Bedeckung wird der Schatten wie bisher flacher.
- **Lichtstrahlen** (`GodRays.ts`, nur High im vorhandenen Composer): Jedes Pixel geht in 28 Schritten auf die Sonne zu und sammelt helle Pixel nahe der Sonne ein. Aus Wolkenlücken, Silberrändern und Baumkronen fallen so Strahlen. Am stärksten sind sie bei tiefer Sonne und aufgerissener Bewölkung, mittags sind sie schwach. Bei hoher Sonne liegt die Schwelle höher, damit nur die hellsten Lücken strahlen. Nachts sind sie aus, ebenso wenn die Sonne hinter der Kamera steht.
- **Himmelsebene:** Sonnen mit Halo, Monde und Gasriesen mit Mare-Struktur, der Nachtmond mit Hof, Sterne, Galaxieband und Polarlicht. Ihre Bedeckung kommt aus derselben Wolkenfunktion, deshalb verschwinden Sonne, Mond und Sterne genau hinter den sichtbaren Wolken. Sterne liegen in einem Würfelraster, höchstens einer pro Zelle und mit Rand. So wird kein Stern abgeschnitten. Ihre Größe richtet sich nach der Pixelgröße, sie bleiben also auch bei kleinen Auflösungen etwa einen Pixel groß, und sie funkeln leicht. Das Galaxieband ist eine je Planet gebackene 512 × 256-Textur im Himmelssystem. Das Polarlicht entsteht aus zwei Vorhängen in 14 Höhenschichten mit Pixel-Jitter, damit keine Streifen sichtbar werden.
- Das IBL bleibt als Textur fest, seine Stärke sinkt nachts auf 16 %.

![Links vorher, rechts nachher: bewölkter Mittag, bedeckter Tag, Abenddämmerung auf der Eiswelt; unten Wolkenschatten auf den Dünen (Wüste 13:00) und Lichtstrahlen durch den Wald (17:30)](visual-style/himmel-wolken-vorher-nachher.jpg)

**Kosten:** RX 9070 XT, 1280 × 720, GPU-Zeit laut Telemetrie, Grüne Ebene mittags (bewölkt) mit allen drei Ausbaustufen. High: Bodenblick 0,98 ms, Himmelsblick 0,65 ms. Medium: 0,54 ms bzw. 0,34 ms. Gegenüber den gebackenen Wolken sind das je nach Blickrichtung etwa 0,2–0,4 ms mehr. Eine Wolkenauswertung liest vier Texturwerte. Der Himmel braucht mit Lichtmarsch (nur wo Wolken sind) und Zirren bis zu 13 Zugriffe pro Pixel, die Himmelsebene weitere vier.

**Für später vorgemerkt: echte Volumenwolken.** Raymarching durch eine dicke Wolkenschicht (Dichtefeld aus 3D-Rauschen, Licht pro Schritt) brächte echte Tiefe, Wolken, die einander verdecken, und Wolken, durch die der Lander im Anflug fliegt. Dafür wären ein eigener Pass in halber Auflösung mit zeitlicher Glättung und eine 3D-Rauschtextur nötig. Die Kosten liegen bei mehreren Millisekunden, sinnvoll also nur als Option für High. Die bestehende Wolkenfunktion (Bedeckung, Drift, Schatten) bliebe die Grundlage.

## Licht in der Welt bei Nacht

- **Waffenlampen** (`OperatorLamps.ts`): Ab der blauen Stunde trägt jeder Operator ein Spotlicht an der Mündung in Blickrichtung. Ein schwacher Lichtkegel im Dunst macht es für Mitspieler sichtbar. Der eigene Kegel ist schwächer, damit er nicht das Bild verschleiert. Die vier Lichter sind immer in der Szene (bei Tag Stärke 0). Der Wechsel zur Nacht übersetzt deshalb keine Shader neu.
- **Biolumineszenz:** Leuchtende Tiere, Sporen und Glühwürmchen nutzen den Dämmerungswert jetzt auch nachts.
- **Bloom auf der Oberfläche:** Auf High, wo der Composer ohnehin läuft, blühen nachts Mond, helle Sterne, Lampen, Mündungsfeuer und Explosionen leicht nach. Medium und Low behalten ihren Renderpfad, sodass auch dort in der Dämmerung keine Shader neu übersetzt werden.
- **Anflug:** In der Bremsphase gilt schon das Licht der Ortszeit. Eine Nachtlandung beginnt also nachts. Wetterpartikel erscheinen erst am Boden.
- **Planetenklang:** Der Grundteppich wird in der Dämmerung um 10 % und nachts um 12 % leiser.

![Grüne Ebene 06:20, 12:00, 17:50 (Gegenlicht), 18:40 (Abendrot), 19:20 (blaue Stunde, Mond), 23:00 (Mondnacht, Waffenlampe); Wüste 22:00 mit Galaxieband, Wald 18:25, Eiswelt 23:30 mit Polarlicht (noch mit gebackenen Wolken)](visual-style/tag-nacht-wechsel.jpg)

## Kosten

RX 9070 XT, High, 1280 × 720, GPU-Zeit laut Telemetrie: Wüste mittags 0,36 ms, um 23:30 0,52 ms (Bodenblick); Eiswelt mittags 0,50 ms, nachts mit Polarlicht 0,62 ms. Der Himmelsblick kostet nachts 0,15–0,4 ms mehr als mittags. Zusätzliche Draw Calls: vier Lichtkegel, nur nachts sichtbar. Die vier Spotlichter erhöhen die Lichtzahl aller beleuchteten Materialien dauerhaft.

## Prüfung

- `apps/client/test/time-of-day-light.test.ts`: Sonnenbahn (Mittag = Profil, 06:00/18:00 am Horizont, Auf- und Untergang gegenüber), Mond nachts oben, Sternhimmel dreht mit, Lichtstimmung ohne Sprünge, Lesbarkeit zu acht Uhrzeiten auf allen Planeten, Schattenraster in Spielminuten.
- `apps/client/test/weather-rendering.test.ts`: jeder Einsatzbeginn auf jedem Planeten.
- `apps/server/test/planet-weather.test.ts`: Uhr (2 min je Stunde, Überlauf nach Mitternacht), Debug-Uhrzeit, Validierung.
- Sichtprüfung: `scripts/playtest-daycycle.mjs [outDir] [planets] [hours]` landet auf jedem Planeten und fotografiert Boden-, Himmels- und Gegenlichtansicht zu frei wählbaren Ortszeiten. `DAYCYCLE_VIEWS=around` erzeugt einen Rundblick, `DAYCYCLE_PERF=1` liest die GPU-Zeit, `DAYCYCLE_QUALITY=medium` und `DAYCYCLE_PRESET=overcast-day` wählen Stufe und Einsatzbeginn, `DAYCYCLE_WEATHER=clear` die Wetterlage. Die Ansicht `sun` blickt direkt in die Sonne (Lichtstrahlen, Sonnenhof).

[Profile und Ausgabepfade](PLANET_ATMOSPHERE_PROFILES.md) · [Kampflesbarkeit](WEATHER_COMBAT_READABILITY.md) · [Licht, Himmel und Sichtweite](ENVIRONMENT_LIGHTING.md)
