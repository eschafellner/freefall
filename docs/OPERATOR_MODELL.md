# Operator: Modell, Rüstungen und Animation

Stand 26. November 2026. Der Operator ist von starren, einzeln instanzierten Segmenten auf ein echtes Skelett mit geskinntem Körper umgestellt. Rüstung, Helm und Rucksack sind austauschbare Ausrüstungsteile, die die ganze Optik verändern. Die Bewegungen entstehen weiter prozedural und servergetaktet, aber auf 27 Knochen mit Zweigelenk-IK, Fußabrollen, Beckenbewegung, Wirbelsäulenverteilung und Feder-Sekundärbewegung.

![Vorher (oben) und nachher (unten)](character/operator-vorher-nachher.jpg)

![Leicht, mittel, schwer und Häftling](character/operator-ruestungen.jpg)

## Überblick

| Baustein | Datei | Aufgabe |
| --- | --- | --- |
| Skelett | `characters/operator/OperatorSkeleton.ts` | 22 Humanoid-Knochen im FREEFALL-Schema plus 5 Hilfsknochen, Bindepose, Proportionen |
| Körper | `characters/operator/BodyLoft.ts` | Loft-Geometrie (Ringe mit Superellipsen-Querschnitt) und Gewichtsfunktionen für Rumpf, Hals, Arme, Beine |
| Garderobe | `characters/operator/Wardrobe.ts` | `PieceKit` zum Bauen von Ausrüstungsteilen, `OperatorWardrobe` setzt Looks zusammen und teilt sie |
| Katalog | `characters/operator/Catalog.ts`, `kit/*.ts` | Alle Rüstungen, Helme, Rucksäcke, Standard- und Häftlings-Look |
| Rig | `characters/operator/OperatorRig.ts` | Ein Skelett je Figur, geskinnte Meshes, Teammarker, Ausrüstungsanker und die komplette Pose |
| IK | `characters/operator/Limb.ts` | Zweigelenk-Lösung, Knochenausrichtung mit Drehachse, Scharniergelenke |
| Federn | `characters/operator/Springs.ts` | Gedämpfte Federn für Waffenträgheit, Treffer, Rucksack; deterministisches Rauschen |

`PlayerVisualController` bleibt die Schnittstelle für `PlayerView` (vier Operatoren) und `ConvictView` (Häftlinge). Der GLB-Pfad (`CharacterClipPlayer`, Retargeting, `SkeletonOverlay`) ist unverändert. Das prozedurale Skelett trägt dieselben Knochennamen wie ein FREEFALL-GLB, sodass spätere Rüstungsassets an beide Rigs passen.

## Skelett

Modellraum in Metern, Füße am Ursprung, −Z vorn, +X rechts. In der Bindepose haben alle Knochen die Einheitsrotation, Gliedmaßen hängen entlang −Y. Bei einem Gliedknochen zeigt lokal −Y zum Kind und −Z nach vorn. Die inversen Bindematrizen sind deshalb reine Verschiebungen.

| Kette | Knochen |
| --- | --- |
| Wirbelsäule | `Hips` (0,96 m) → `Spine` → `Chest` → `UpperChest` → `Neck` → `Head` |
| Arme | `Left/RightShoulder` (Schlüsselbein) → `UpperArm` (0,29 m) → `LowerArm` (0,26 m) → `Hand` |
| Beine | `Left/RightUpperLeg` (0,42 m) → `LowerLeg` (0,41 m) → `Foot` → `Toes` (Fußballen) |
| Hilfsknochen | `Left/RightPauldron` (folgt dem Oberarm zur Hälfte), `Left/RightTasset` (schwingt mit dem Oberschenkel nach vorn, nie zurück), `Backpack` (gefedert) |

Die Waffe hängt wie bisher an einem Waffenrahmen (`OperatorRig.torso`) am `UpperChest`. Er liegt an der Stelle des alten Torso-Ursprungs, daher gelten Waffensockets, Mündungsregeln und die taktischen Haltungen unverändert.

## Modell und Rendering

Jeder Look wird zu **einer geskinnten Geometrie pro Materialkanal** zusammengesetzt: `cloth` (Stoff, Gurtband, Stiefel, Metallanteil 0,04) und `plate` (lackierte Platten, Metallanteil 0,24). Starre Teile wie Platten, Taschen, Handschuhe oder Helmschalen sind zu 100 % an ihren Knochen gewichtet. Der Grundanzug, Gürtel, Kummerbund und die Bauchschienen des schweren Satzes sind über Gewichtsfunktionen weich an mehrere Knochen gebunden. Ellbogen, Knie, Hüfte, Taille und Hals verformen sich deshalb, statt aufzuklaffen. Ein Operator kostet unabhängig von der Teilezahl **zwei Draw Calls**. Alle Operatoren mit gleichem Look teilen dieselbe Geometrie.

Die Oberfläche nutzt weiter die Vertexattribute aus `ModelParts`: Farbe, `surface` (Rauheitsfaktor, Eigenleuchten) und die eingebrannte Fugenabdunklung. Lofts schattieren Falten und Unterseiten über Ringfaktoren. `ModelParts` kann dafür jetzt Teile mit Hautgewichten (`skinned`, `skin`), Versatz (`offset`), eigene Geometrie (`custom`) und Gier-Rotation für Boxen bauen.

Teammarker (HUD-Farbe) bleiben einzelne Meshes am Knochen. `PlayerRigBatches` instanziert weiter alle starren Teile (Waffen, Holster, Stim, Granate, Marker) und durchsucht die Rigs dafür jedes Bild, sodass Looks zur Laufzeit wechseln können. Geskinnte Körper rendern sich selbst. Ihre Weltmatrix trägt nur den Transport (Albatross-Abhebung, Ballonseil). Liegt das Rig außerhalb des Sichtkegels, werden sie ausgeblendet.

| Look | Dreiecke (Stand Dezember 2026, mit Rucksack) |
| --- | ---: |
| SR-4 Späher (leicht) | 13.680 |
| FR-7 Feldpanzer (mittel, Standard) | 15.856 |
| BW-9 Bollwerk (schwer) | 16.912 |
| KR-12 Koloss (überschwer) | 19.236 |
| Gewahrsam (Häftlinge) | 11.110–13.530 |

Richtwert bleibt 25.000 Dreiecke und 80 Knochen pro Figur. Ein Look wird beim ersten Gebrauch einmal gebaut und danach geteilt.

## Oberflächen, Farben und Teammarker

Seit Dezember 2026 zeichnen die Looks mit eigenen Materialien aus [WardrobeMaterial.ts](../apps/client/src/rendering/characters/operator/WardrobeMaterial.ts). Pro Kanal (Stoff, Platte) gibt es ein Shaderprogramm. Texturen und zusätzliche Draw Calls kommen nicht dazu, alles wird im Fragment-Shader aus Rauschen berechnet:

- **Fleckung:** leichte Farbschwankung im Raum der Bindepose. Das Muster bleibt so auf dem Körper und schwimmt beim Bewegen nicht.
- **Stoff:** feines Gewebe in Farbe und Normale. Es blendet aus, bevor es auf Distanz flimmert.
- **Lack:** abgeplatzte Kanten auf den Fasen der Platten, dazu kleine Kratzer. Den Kantenwert schreibt `ModelParts` mit `edges: true` als Vertexattribut `edge` (nur abgerundete Kästen). Glas, Linsen und leuchtende Teile bleiben sauber.
- **Schmutz:** Staub steigt von den Stiefeln bis zu den Knien (Höhe in der Bindepose) und liegt auf Flächen, die nach oben zeigen. Farben: `WARDROBE_SURFACE.dust` und `.bare`.
- **Randlicht:** weicher Saum an streifenden Winkeln, beleuchtet mit der Umgebungsstrahlung der Szene. Er hebt dunkle Rüstung vom Boden ab und wird nachts mit dem Umgebungslicht schwächer.

Gehaltene Requisiten (Injektor, Granate) nutzen `wardrobe.propMaterial` ohne Schmutz.

Die Paletten von FR-7, SR-4, BW-9 und KR-12 sind heller und haben mehr Kontrast zwischen Platte und Stoff. Die Teamfarbe sitzt jetzt auf beiden Schultern, hinten am Helm und auf einer Helmseite (`kit.marker`), nicht mehr nur als kleines Feld auf der linken Schulter.

### Formen (Dezember 2026)

Schulterschalen, Knie- und Ellbogenschützer sowie Helmanbauten entstehen mit `arcPlate` aus [Parts.ts](../apps/client/src/rendering/characters/operator/kit/Parts.ts). Das ist ein gewölbtes Plattensegment mit echter Dicke und Rand, das sich zu beiden Enden hin schließt (`taper`). Rand und Außenkante tragen das `edge`-Attribut für abgeplatzten Lack.

- Schultern: eine offene Kappe über dem Deltamuskel und darunter gestufte Lamellen am Oberarm. Pro Rüstung: SR-4 ein gestepptes Polster, FR-7 Kappe mit Lamelle und Ockerstreifen, BW-9 drei Lagen mit Nieten, KR-12 vier Lagen mit Nackenschutz. Vorher waren es geschlossene Lofts, die wie Kugeln oder Pilze wirkten.
- Knie und Ellbogen: Schalen, die um das Gelenk greifen. Knie mit Grat und, bei BW-9 und KR-12, einer Lamelle darüber.
- Helme BW-9 und KR-12: Stirnschirm über dem Sehschlitz, gestufter Nackenschutz, Funkmodule an den Seiten, rauchgraues statt rot leuchtendes Visier. BW-9 hat einen V-förmigen Kieferschutz. KR-12 trägt statt zweier „Augen“ einen Sensor an der rechten Schläfe.
- FR-7: MOLLE-Reihen auf der Mittelplatte und den Kummerbund-Flügeln, Zuggriff an der Rückenplatte.
- Handschuhe (`glove` in Parts.ts, gilt auch für Convicts): vier Finger aus je drei Gliedern, die sich um die Griffachse (`GRIP_POINT`) legen, ein Daumen über der Vorderseite, ein gerundeter Handrücken mit Knöchelwulst, eine Stulpe mit Lasche. BW-9 und KR-12 haben Knöchel- und Handrückenplatten sowie eine Stulpe, die zum Unterarm hin aufweitet. Vorher waren es Quader.
- SR-4: Sturmhaube über dem gemeinsamen Schädel aus [Head.ts](../apps/client/src/rendering/characters/operator/kit/Head.ts) (wie bei den Convicts), mit Nasenrücken und Mundfalte; die Brille sitzt auf Augenhöhe.

Budgets: SR-4 13 680, FR-7 15 856, BW-9 16 912, KR-12 19 236 Dreiecke (Grenze 25 000).

## Rüstungssystem

Wie im Vorbild Helldivers bestimmt die Ausrüstung die Silhouette. Ein Look besteht aus drei Slots:

| Slot | Inhalt | Beispiele |
| --- | --- | --- |
| `armor` (Rüstung) | Grundanzug, Platten, Handschuhe, Stiefel, Gürtel, Holsterposition, Gewichtsklasse | `sr4` leicht, `fr7` mittel, `bw9` schwer, `gewahrsam` |
| `helmet` (Helm) | alles am Kopf, bei offenen Helmen auch Gesicht und Sturmhaube | `sr4-haube`, `fr7-helm`, `bw9-helm`, `gewahrsam-haube` |
| `pack` (Rucksack) | Teile am gefederten `Backpack`-Knochen, Teammarker, Anker für Beschriftungen | `funk`, `versorgung`, `seesack` |

![Haltungen und Aktionen](character/operator-haltungen.jpg)

**Netzvertrag.** `PlayerState.look?: OperatorLook` (`packages/shared/src/contracts/messages.ts`) trägt die drei IDs. Fehlt das Feld, trägt der Operator den Standard (`fr7`, `fr7-helm`, `funk`). Unbekannte IDs fallen slotweise auf den Standard zurück (`OperatorWardrobe.resolve`), ein älterer Client zeigt also bei neuen Teilen den Standard statt eines Fehlers. `PlayerView` setzt den Look jedes Bild aus dem Snapshot; ohne Änderung kostet das einen Vergleich. Seit 8.3A setzt der Server das Feld aus dem Loadout (`armors[].visual`, `backpacks[].visual`), sobald es vom Standard abweicht ([Rüstungssystem](RUESTUNGSSYSTEM.md)). `scripts/playtest-operator.mjs` zeigt am Carrier, dass ein Look Ende-zu-Ende ankommt.

**Neues Teil anlegen.** Ein `WardrobeItem` hat `id`, `slot`, Anzeigename, optional Gewichtsklasse und Beschreibung sowie `build(kit)`. In `build` beschreibt `PieceKit` das Teil:

```ts
export const MEIN_HELM: WardrobeItem = {
  id: 'mein-helm', slot: 'helmet', name: 'MK-2 Pionierhelm',
  build(kit) {
    kit.on('Head', (m) => {                       // knochenlokal: Ursprung = Bindeposition des Knochens
      hard(m, () => m.custom(loft([...ringe]), 0x58614f, false));
      lit(m, .3, () => m.box(0x132730, 0, .075, -.15, .13, .05, .02, .009));
    });
  },
};
```

| Methode | Zweck |
| --- | --- |
| `kit.on(knochen, zeichne, kanal)` | starre Formen an einem Knochen, Koordinaten relativ zu seiner Bindeposition |
| `kit.both(name, (m, seite) => …)` | dasselbe Teil links (−1) und rechts (1) gespiegelt, z. B. `Pauldron`, `LowerLeg`, `Hand` |
| `kit.skin(gewichte, zeichne, kanal)` | weich verformte Formen im Modellraum (`torsoWeights`, `armWeights`, `legWeights`, `neckWeights`) |
| `kit.marker(knochen, position, normale, größe)` | Teamfarben-Patch |
| `kit.anchor(slot, knochen, position)` | Ausrüstungsanker, z. B. Holster (`SecondaryWeapon`) oder Rucksack-Beschriftung |

Bausteine wie `suit`, `belt`, `torsoBand`, `pouch`, `glove`, `boot`, `toeCap`, `hard` und `lit` liegen in `kit/Parts.ts`. Danach das Teil in `WARDROBE` (`Catalog.ts`) eintragen. `apps/client/test/operator-rig.test.ts` prüft für die Beispiel-Looks Budget, Hautgewichte und Wechsel.

**Rüstungen spielwirksam machen.** Seit 8.3A sind die Schritte 1–3 für Rüstungspunkte umgesetzt ([Rüstungssystem](RUESTUNGSSYSTEM.md)); Tempo und Ausdauer sind als Konzept beschrieben. Ursprünglicher Plan:

1. Rüstungs-, Helm- und Rucksack-IDs mit Werten (Rüstungsklasse, Tempo-Faktor, Ausdauer, Passivbonus) in den Balance-Daten anlegen, mit denselben IDs wie im Katalog.
2. `LoadoutSelection` um `armorId`, `helmetId`, `packId` erweitern, im Account speichern und an der Ausrüstungsstation („Rüstung“-Raum des Carriers) wählbar machen.
3. `playerSnapshot` sendet `look` aus dem Loadout, nur wenn er vom Standard abweicht.
4. Optional die Gewichtsklasse an die Bewegung koppeln: `CompiledLook.weight` liegt im Rig bereits vor, etwa für tieferes Becken oder schwereren Schritt.
5. GLB-Teile: Ein produziertes Rüstungsasset wird auf das FREEFALL-Skelett geskinnt (gleiche Knochennamen und Bindepose, siehe [Asset-Anforderungen](CHARACTER_ASSET_REQUIREMENTS.md)) und kann als weiteres `WardrobeItem` dieselben Slots belegen.

## Bauplan: neue Rüstung

Dieser Abschnitt richtet sich an alle (auch Agenten), die eine weitere Rüstung oder einen Helm bauen. Ziel ist, dass jede neue Rüstung auf demselben Niveau liegt wie FR-7, SR-4, BW-9 und KR-12. Rucksäcke sind ausgenommen, sie werden gesondert neu gebaut; Rucksack-Teile und den `Backpack`-Knochen nicht verändern.

### 1. Vorher festlegen

- **Rolle und Gewichtsklasse** (leicht, mittel, schwer, überschwer) und eine Silhouette, die sich auf 30 m von den vier vorhandenen unterscheidet: Schulterbreite, Helmform, Verhältnis von Platte zu Stoff. Mit dem Nutzer abstimmen, bevor gebaut wird.
- **Palette** als `C`-Objekt in der neuen Kit-Datei, nach dem Muster der vorhandenen: Grundstoff, Platte, Plattenschatten, Plattenakzent, Gurtband, Gummi/Dunkel, Gelenk und genau eine Akzentfarbe für Streifen (FR-7 Ocker, BW-9 Gelb, KR-12 Orange). Platten müssen sich deutlich vom Stoff abheben. Große Flächen nie fast schwarz (unter etwa `0x1a1a1a`), sonst verschwinden Form, Randlicht und abgeplatzter Lack. Die Teamfarbe gehört nicht in die Palette.

### 2. Dateien

1. Neue Datei `kit/<Name>.ts` mit `<ID>_ARMOR` (Slot `armor`, mit `weight`) und `<ID>_HELMET` (Slot `helmet`). Vorlage: [Standard.ts](../apps/client/src/rendering/characters/operator/kit/Standard.ts) (FR-7) für leicht und mittel, [Heavy.ts](../apps/client/src/rendering/characters/operator/kit/Heavy.ts) und [Colossus.ts](../apps/client/src/rendering/characters/operator/kit/Colossus.ts) für schwer.
2. Beide Teile in `WARDROBE` in [Catalog.ts](../apps/client/src/rendering/characters/operator/Catalog.ts) eintragen.
3. Spielwerte nach [Rüstungssystem](RUESTUNGSSYSTEM.md): `armors[]` in `packages/shared/src/balance/data/equipment.json` (`weightClass`, `armorRating`, `visual: { armor, helmet }`, `modifiers`), Freischaltung `upgrade.*` mit Preis in `packages/shared/src/definitions/unlocks.ts`, Symbol in `apps/client/src/ui/HudIcons.tsx`. Die Rüstkammer zeigt die Rüstung danach von selbst. Danach `npm run build -w @freefall/shared`.

### 3. Pflichtbestandteile

| Bereich | Baustein | Maßstab |
| --- | --- | --- |
| Grundanzug | `suit` über `kit.skin` | Stoffkanal, weich gewichtet |
| Torso | `torsoBand`, Lofts, Platten als `box` mit Fase | Plattenträger oder Brustpanzer mit Details (MOLLE, Taschen, Griff, Kummerbund) |
| Schultern | `arcPlate`: Kappe plus 1–3 Lamellen | nie geschlossene Lofts oder Ellipsoide (wirken wie Kugeln oder Pilze). Ausgangswerte: FR-7 Radius .118, KR-12 .148 |
| Ellbogen, Knie | `arcPlate` (`pitch` +π/2 bzw. −π/2), Knie mit Grat | Schale greift um das Gelenk |
| Hände | `glove` | `knuckle` für gepanzerte Handschuhe, `gauntlet` für schwere Stulpen |
| Füße | `boot`, `toeCap` | |
| Gürtel, Taschen | `belt`, `pouch`, `kit.anchor('SecondaryWeapon', …)` für das Holster | |
| Teamfarbe | `kit.marker` | beide Schultern (auf der Kappe), Helm hinten und eine Helmseite |
| Helm | Schale als Loft mit Abstand zum Schädel (`skullShell` aus [Head.ts](../apps/client/src/rendering/characters/operator/kit/Head.ts)), Visier mit `lit`, Anbauten (Funk, Stirnschirm, Nackenschutz als `arcPlate`) | Visier rauchig, schwach leuchtend (`lit` .2–.3); keine roten „Roboteraugen“ |
| Offenes Gesicht | `head`, `neck`, `COMPLEXION` aus Head.ts | nie ein eigenes Kopf-Ellipsoid |

### 4. Regeln

- Platten in `hard(…)` (Plattenkanal), Stoff im Kanal `cloth`.
- Sichtbare Platten als Box mit Fase (`bevel` ≥ .006) oder `arcPlate`. Nur dort entsteht abgeplatzter Lack an den Kanten; scharfe Quader wirken nackt.
- Nichts schwebt: Anbauten auf die Oberfläche rechnen, etwa Nieten aus Radius und Winkel der Kappe. Seiten- und Rückansicht ohne Lücken.
- Nichts durchdringt sich in Hocke, Hechtsprung, Sprint und Anschlag (Schultern gegen Helm, Knie gegen Oberschenkelplatten, Hände an der Waffe). `GRIP_POINT` nicht verschieben.
- Proportionen: Helm wie die vorhandenen (Schädel etwa 18 cm breit), Schultern nicht breiter als KR-12.
- Budget: Ziel unter 20.000 Dreiecken für den ganzen Look mit Rucksack, harte Grenze 25.000; 80 Knochen bleiben unverändert. Segmentzahlen klein halten (`tube` 12–14, `arcPlate`-Standard).

### 5. Prüfen und Abnahme

1. `cd apps/client && npx tsc --noEmit` und `node --conditions=development --test --test-isolation=none apps/client/test/*.test.ts` (vom Projektordner aus).
2. Dreiecke ausgeben:
   ```sh
   node --conditions=development -e "import('./apps/client/src/rendering/characters/operator/Catalog.ts').then(({ WARDROBE, createOperatorWardrobe }) => { const w = createOperatorWardrobe(); for (const a of WARDROBE.filter((i) => i.slot === 'armor')) { const helmet = WARDROBE.find((i) => i.slot === 'helmet' && i.id.startsWith(a.id + '-')); if (!helmet) continue; const l = w.look({ armor: a.id, helmet: helmet.id, pack: 'funk' }); console.log(l.key, l.triangles); } })"
   ```
3. Sichtprüfung **neben den vorhandenen Rüstungen**; der direkte Vergleich ist der eigentliche Maßstab:
   ```sh
   PLAYWRIGHT_MODULE=… node --conditions=development scripts/preview-operator.mjs [Ausgabeordner] --night
   ```
   Das Skript rendert alle Rüstungen aus dem Katalog (jede mit ihrem Helm `<id>-…`) ohne Spielserver. Es speichert Aufstellungen von vorn, im Dreiviertel, von der Seite und von hinten, kniend (vorn, Seite, im Anschlag) sowie je Rüstung eine Nahaufnahme von Helm und Händen. Mit `--night` kommt jedes Bild zusätzlich bei Nacht. Weitere Optionen: `--armors=fr7,neu` (Auswahl), `--convicts` (Häftlinge anhängen), `--pack=…`, `--no-closeups`. Bei Fehlern im Browser endet es mit Code 1. Im Spiel: `scripts/playtest-operator.mjs` (Rüstkammer und Deck). Das Skript arbeitet mit festen Wartezeiten; ein einzelner Timeout unter SwiftShader ist kein Fehler, einmal wiederholen.
4. Abnahme: alle Pflichtbestandteile vorhanden, keine schwebenden oder durchstoßenden Teile, Kantenverschleiß sichtbar, Teamfarbe an vier Stellen, Budget eingehalten, Tests grün. Kurz in diesem Dokument unter „Formen“ und in der Dreieckstabelle nachtragen.

## Animation

![Lauf, Sprint, Gehen, Seitwärts im Anschlag](character/operator-bewegung.jpg)

Gameplay besitzt weiter die Position. `CharacterAnimation` und `TacticalAnimation` liefern Gangphase, Haltungsgewichte und Aktionsfortschritt aus Prediction oder Snapshot. Lokale und fremde Operatoren laufen durch denselben Code, Servertakte (Nachladen, Ausrüstung, Haltungen, Hechtsprung) sind unverändert.

| Schicht | Verhalten |
| --- | --- |
| Gangzyklus | Stehphase 60 % beim Gehen, 30 % im Lauf (5,8 m/s), 23 % im Sprint. Die Schrittfrequenz steigt von 1,1 auf 2,0 Zyklen/s. Der Standfuß legt genau die Bodenstrecke zurück (Kontaktlänge höchstens 1,1 m). |
| Fuß | Fersenaufsatz mit angehobenen Zehen, flache Mitte, Abrollen über den Ballen, die Zehen bleiben dabei am Boden. Schwungphase: Ferse hoch hinter dem Körper, Knie zieht durch, Fuß greift vor und hebt die Zehen zum Aufsatz. Der Fuß hebt sich mit dem Tempo höher, im Lauf etwa 30 cm, im Sprint über 40 cm. |
| Becken | Federndes Absenken unter Last im Lauf, inverses Pendel beim Gehen, seitliches Pendeln zum Standbein, Hüftsenkung auf der Schwungseite, Gierbewegung mit dem Schritt. Schräg- und Seitwärtslauf drehen Becken und Füße in die Laufrichtung (bis 46°), Rückwärtslauf leicht schräg. |
| Wirbelsäule | Die Differenz zwischen Becken und Brust verteilt sich 36/34/30 % auf die drei Rumpfknochen. Die Brust bleibt zum Ziel ausgerichtet, während das Becken arbeitet. Vorlage im Lauf und Sprint, Beschleunigungs- und Bremsneigung über eine Feder mit leichtem Nachschwingen. |
| Gewehrhaltung | Der Oberkörper ist eingedreht (rechte Schulter zurück, 17–21°), die Waffe wird ohne diese Drehung geführt und zeigt geradeaus. Dadurch erreichen beide Hände Griff und Handschutz mit natürlichen Ellbogenwinkeln (rechts etwa 60°, links 130–140° im Anschlag). Beim Zielen geht der Kopf an den Schaft. |
| Arme | Schlüsselbein zieht zur Hand vor und hoch, danach Zweigelenk-IK auf das Handgelenk hinter dem Faustmittelpunkt. Die Faust schließt sich um den Griff entlang der Griffneigung, die Stützhand liegt mit der Handfläche nach oben unter dem Handschutz. |
| Waffe | Federn für Trägheit bei Beschleunigung, Drehung und Fußaufsatz, beim Zielen 70 % ruhiger. |
| Kopf | stabilisiert gegen das Wippen des Körpers, folgt dem Blick, schaut in Kurven voraus und in Ruhe gelegentlich umher. Liegend und im Fallen reitet der Kopf auf der Brust. |
| Ruhe | Atmen, langsame Gewichtsverlagerung mit entlastetem Knie, Mikrobewegung der Waffe. Die Füße stehen fest in der Welt. Dreht sich der Körper weiter als etwa 24° oder verschiebt er sich um 11 cm, setzt zuerst der weiter entfernte Fuß in 0,26 s nach. Nach einem Lauf stellen sich die Füße so von selbst wieder hin. |
| Hilfsknochen | Schulterschalen folgen dem Oberarm zur Hälfte, Beinschutz schwingt mit dem Oberschenkel nach vorn, der Rucksack federt bei jedem Aufsatz. |
| Gewicht und Erschöpfung | Die Gewichtsklasse der Rüstung (seit 8.3B) macht den Schritt schwerer oder federnder; bei leerer Ausdauer atmet der Operator schnell und tief und sackt im Stand nach vorn ([Rüstungssystem](RUESTUNGSSYSTEM.md#2-laufgeschwindigkeit-und-ausdauer-83b)). |
| Reaktionen | Treffer werfen die Brust zurück und verdrehen sie abwechselnd zu einer Seite (Feder statt starrer Neigung). Beim Tod knicken zuerst die Knie ein, dann kippt der Körper nach vorn, die Arme fallen schlaff zur Seite. |
| Hocke | In Ruhe Kniestand auf dem rechten Knie mit aufgestelltem linkem Fuß, in Bewegung Gang auf gebeugten Beinen. Die Waffe hält der Operator dabei wie im Stehen (Schaft in der Schulter, Waffe vor der Brust) und zielt nur. An den Schusspunkt der Spiellogik (45 cm seitlich) ist sie nur in Bauch- und Rückenlage und beim Rutschen gebunden; vorher hing sie auch kniend dort und stand seitlich vom Körper ab. Rutschen, Bauch- und Rückenlage, Hechtsprung und Aufstehen nutzen dieselben Gewichte wie vorher, jetzt mit Knien und Füßen, die der Knochenrichtung folgen. |

Die Pose kostet im Mittel 0,034 ms pro Operator (`scripts/tactical-component-bench.ts`, p99 0,06 ms). `scripts/motion-bench.ts` zeigt unverändert 0,00 m/s Fußgleiten in den gleichförmigen Szenarien.

## Prüfen

| Prüfung | Befehl oder Ort |
| --- | --- |
| Rig, Looks, Budget, Hautgewichte, Griff, gepflanzte Füße, Lauf, alle Haltungen, Transport | `apps/client/test/operator-rig.test.ts` |
| Budget und Oberflächendaten | `apps/client/test/character-models.test.ts` |
| Vergleichsbilder aller Rüstungen (Aufstellung aus vier Richtungen, kniend, Helm, Hände, Tag/Nacht) | `PLAYWRIGHT_MODULE=… node --conditions=development scripts/preview-operator.mjs [Ordner] [--night]` |
| Spiel im Browser: Ruhe, Lauf, Sprint, Stopp, Seitwärts im Anschlag, Hocke, Hechtsprung, drei Rüstungen am Carrier | `PLAYWRIGHT_MODULE=… node --conditions=development scripts/playtest-operator.mjs [Ordner]` |

## Grenzen

- Finger sind als geschlossene Faust modelliert. Die Unterarmdrehung sitzt im Handknochen und wird von Stulpe und Unterarmschutz verdeckt.
- Die Füße stehen auf der Bodenebene der Figur. Auf geneigtem Gelände gibt es noch keine Fuß-IK pro Bein.
- Spieler werfen weiter Kontaktschatten statt Schattenkarten-Schatten, weil die Sonnenschatten nur für statische Geometrie aktualisiert werden.
- Helme sind an die Rüstung gebunden; eine getrennte Helmauswahl gibt es noch nicht.
