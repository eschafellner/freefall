# Convict System

Jede Mission initialisiert vier Convicts mit instancebezogenen Entity-IDs. Sie reisen in der Kabine mit und belegen keine Operator-Slots. Nach `DEPLOYED` verlassen sie die Kabine und besetzen feste Verteidigungspositionen rund um das Schiff.

`Convicts` prüft Sicht und Reichweite, schießt auf nahe Schwarmgegner und verwendet das vorhandene Schaden- und ShotEvent-Format. Die NPCs besitzen unabhängige HP, Waffen- und Rüstungs-IDs, Magazin, Nachladezeit und einen persistierenden Todesstatus innerhalb des Einsatzes. Gegner greifen Convicts mit demselben Nahkampfsystem wie Operatoren an. Die Bewegungs-/Zielregeln bleiben auf allen Stufen gleich.

| Schwierigkeit | Ausrüstungs-ID | Waffe | HP / Schadensminderung |
| --- | --- | --- | --- |
| Leicht | `security-surplus` | `kestrel-service` | 150 / 5 |
| Normal | `field-standard` | `kestrel-standard` | 132 / 4 |
| Herausfordernd | `light-webbing` | `kestrel-reserve` | 118 / 3 |
| Schwer | `aged-infantry` | `kestrel-legacy` | 106 / 2 |
| Extrem | `worn-reserve` | `kestrel-worn` | 96 / 1 |
| Albtraum | `restricted-issue` | `kestrel-restricted` | 84 / 0 |
| FREEFALL | `minimum-issue` | `kestrel-minimum` | 72 / 0 |

Die provisorischen Datenprofile skalieren auch Waffenschaden, Feuerrate und Magazingröße. Der Server bestimmt alle Werte. Die Clientmodelle verwenden das Soldatenrig mit den Convict-Teilen aus [Convict.ts](../apps/client/src/rendering/characters/operator/kit/Convict.ts) und die vorhandenen Waffen. [Charaktersystem](CHARACTER_SYSTEM.md)

Alle tragen denselben etwas weiter geschnittenen Overall (ohne Steppstreifen) mit Kragen, Reflexstreifen, Panzertape-Flicken und Beintaschen, ein Gewahrsamshalsband, Handgelenksfesseln mit Statuslicht, Schulterpolster (links Schrottblech, rechts Segeltuch), flache Knie- und Schienbeinplatten und einen Seesack mit Schlafrolle. Weste und Kopf unterscheiden sich pro Slot (`CONVICT_LOOKS`):

| Slot | Weste | Kopf |
| --- | --- | --- |
| C–01 | Festgeschnallte Schrottplatten | Haube, Atemmaske mit Doppelfilter, Brille |
| C–02 | Geschweißte Plattenweste mit Magazintaschen | Strickmütze, hochgeschobene Brille, Halstuch |
| C–03 | Festgeschnallte Schrottplatten | Verbeulter Helm mit Sehschlitz-Visier |
| C–04 | Geschweißte Plattenweste mit Magazintaschen | Rasierter Kopf, Funkbügel, Halbmaske |

Köpfe (Dezember 2026): Der Schädel ist ein Loft (`SKULL` in [Head.ts](../apps/client/src/rendering/characters/operator/kit/Head.ts), den auch die Sturmhaube des SR-4 nutzt) mit Kiefer, Kinn, Wangenknochen, Brauenwulst, Nase, Lippen und Ohren. Er ist so groß wie die Operatorhelme: Kinn knapp über dem Halsband, Scheitel bei etwa 1,77 m, 18 cm breit und 22 cm tief. Vorher saß ein 17 cm breites Ellipsoid auf dem orangefarbenen Overallhals und wirkte neben Rumpf und Helmen zu klein. Freiliegende Köpfe bekommen einen hautfarbenen Hals, die Haube einen Stoffhals. Mütze, Halstuch, Helm, Funkbügel und Atemmasken sitzen auf demselben Loft (`skullShell`, `band`), passen also bei künftigen Größenänderungen mit. C–02, C–03 und C–04 haben unterschiedliche Hauttöne (`COMPLEXION`). Jeder Look bleibt unter 14 000 Dreiecken (mit den gegliederten Handschuhen).

Missionszustände kommen nur mit 5 Hz an. Pro Snapshot rückt ein laufender Convict deshalb etwa einen Meter vor. `ConvictMotion` fährt jeden Snapshot als gleichförmiges Segment über das gemessene Snapshot-Intervall ab. Die Laufanimation sieht so die echte Marschgeschwindigkeit von 5,1 m/s und bleibt im Laufschritt. Zuvor schwankte die Geschwindigkeit fünfmal pro Sekunde zwischen etwa 2,7 und 6,8 m/s, und der Gang flackerte zwischen Gehen, Laufen und Sprint. Treffer spielen die Zuckreaktion des Rigs. Die frühere zusätzliche Rollbewegung der Wurzel summierte sich jedes Frame auf und kippte Modelle seitlich in den Boden.

Individuelle Rüstungs- und Waffenmodelle pro Schwierigkeitsprofil sowie animiertes Sitzen stehen aus. Balancing und Übernahme in eine spätere Equipment-Registry sind offen.
