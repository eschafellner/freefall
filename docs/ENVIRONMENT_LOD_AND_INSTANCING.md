# FREEFALL · LOD und Instancing 7.7B

| Grafikstufe | Anteil im Dekokatalog | Deko-Ausblenddistanz | Terrain-Samples bis | Baumkronen Nah-LOD am Chunkzentrum | Gelände-Nahnetz | Texturkachel |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Low | 30 % | 34 m | 72 m | 60 m | 115 m | 256 |
| Medium | 72 % | 68 m | 150 m | 105 m | 175 m | 512 |
| High | 100 % | 95 m | 215 m | 150 m | 240 m | 512 |

Stand 01.12.2026 (Planetengrafik, [PLANETENGRAFIK](PLANETENGRAFIK.md)): Alle Sichtweiten sind angehoben; davor galten 21/40/57 m Deko, 52/100/142 m Terrain-Samples, 45/69/92 m Kronen und fest 105/140 m Gelände-Nahnetz.

Dichte und Reichweite sind Teil von `GRAPHICS_QUALITY`. Dekoration nutzt nach Chunk und Asset gruppierte Instanzen. Größendämpfung im Vertex-Shader setzt bei 72 % der maximalen Reichweite ein. Batch- und Frustum-Culling verwenden vollständige konservative Bounds. Die Allocations und Positionen sind unabhängig von der gewählten Grafikstufe. Distanzwechsel behalten dieselben Meshes und Matrixdaten.

Fels- und Eisinstanzen werden in Gruppen von 120 m nach Material gebündelt und haben zwei Geometrie-LODs. Deren Auswahl nutzt den Abstand zum Batch-Bounds und 7 m Hysterese. Bäume bleiben in 60-m-Gruppen, nah und fern teilen sich das Kronenmaterial. Stämme und physische Felsen behalten bei allen Stufen ein sichtbares Mesh im Frustum. Terrain-LOD verwendet weiterhin gemeinsame Randvertices für angrenzende Chunks. Das Höhenfeld, Terrain-Kollision und Spawn- und Missionslogik sind unabhängig von diesen Renderregeln.

Kleine Deko wirft keine dynamischen Schatten. Nahkronen und Nahfelsen werfen in erreichbarer Entfernung Schatten gemäß dem 7.7A-Schattenfenster. Low deaktiviert den Schattenpass wie zuvor. Blatt-, Nadel- und Farnformen verwenden opake geschnittene Geometrie mit Tiefenschreibzugriff. Dies vermeidet transparente Gras- und Kronenkarten.

Beim Planwechsel entfernt `disposeMissionMeshes` die Missionsgruppe. Es gibt Instanzpuffer, eindeutige Geometry- und Materialobjekte sowie die pro Mission erzeugten DataTextures einschließlich des im Shader gebundenen Terrain-Arrays frei. Gemeinsam genutzte Szenenmaterialien und ihre Texturen leben bis zum Ende des Renderers. Der Finalizer sammelt die Missionstexturen und direkt referenzierten Materialmaps zusammen, bevor er sie dedupliziert freigibt.

[Messwerte](ENVIRONMENT_PERFORMANCE.md) · [Asset-Katalog](ENVIRONMENT_ASSET_CATALOG.md)
