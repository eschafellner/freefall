# Albatross 02

Pro Einsatz existiert eine `Albatross`-Entity mit stabiler ID, Landeposition, Rumpfzustand und vier einzeln adressierbaren Düsen. Server und Client nutzen dieselbe Kabinenfläche und dieselben Kollisionselemente. Das Modell besitzt acht Halteplätze, eine animierte Rampe und separat dargestellte Triebwerksbaugruppen. Die positionsgebundene Darstellung wird am Touchdown von der Andockposition auf die Landestelle umgesetzt.

| Zustand | Regel |
| --- | --- |
| `OPERATIONAL` | Rumpf und alle Düsen unbeschädigt |
| `DAMAGED` | Rumpf- oder Düsenschaden, mindestens eine Düse zündet noch |
| `DISABLED` | Alle vier Düsen zerstört (seit 8.3C, vorher zwei) |
| `DESTROYED` | Rumpf bei null HP |
| `DEPARTED` | Ohne Trupp abgeflogen (seit 2026-11-27): kein Schiff, keine Kollision, kein Nachschub, nur noch Ballon |

Die provisorische Konfiguration `ALBATROSS` setzt 1.700 Rumpf-HP und 330 HP pro Düse. Treffer erzeugen `AlbatrossDamaged`. Snapshots erhalten den letzten Treffertick und den Health-State auch nach Verbindungswechsel. Beschädigte Düsen zeigen schwächeren Schub und Rauch, zerstörte Düsen zünden nicht. Ein Wrack bleibt mit Kollision in der Landschaft erhalten.

Die bestehende Gegnersteuerung kann Ziele in der Nähe der Landestelle verfolgen. Ein vorhandenes Operatorziel hat Vorrang. Patrouillen im Alarm- oder Untersuchungszustand können danach Convicts und erreichbare Rumpf- oder Düsenoberflächen angreifen. Rufende Einheiten behalten ihre bisherige Aufgabe. Die Nahkampf-Schadensverarbeitung gilt für alle diese Ziele. Ein flugunfähiges Schiff sperrt den Start. Ein Abflug-Countdown kann durch Schaden abgebrochen werden. Der Extraktionsballon bleibt verfügbar. Ablauf und Regeln des Starts: [Startsequenz](#startsequenz-2026-11-27).

`AlbatrossView` kapselt das Fallback-Modell und visualisiert denselben Zustand beim Boarding, in der Fallkamera und am Boden. Modell, Schadensdarstellung, Audio und Balancewerte sind Kandidaten für einen finalen Asset- und Design-Pass.

## Modell 2026-11-22

Das Außenmodell bekam abgeschrägte Dachkanten, ein Rückengrat mit Kühlgittern, Sensorkuppel und Antennen, ein gepanzertes Bugkinn mit Cockpitrahmen, Panelfugen und Lufteinlässe an den Flanken, abgerundete Panzerschürzen, Verkleidungen über den Triebwerksträgern, gebänderte Triebwerksgondeln mit Kappen, Positionslichter (Backbord rot, Steuerbord grün) und Warnwinkel am Heck. Neu sind außerdem ein keramischer Hitzeschild unter Bauch und Kinn, der beim Eintritt glüht, und ein vierbeiniges Teleskopfahrwerk mit Federung für den Aufschlag. Die Details liegen außerhalb des Kabinenvolumens, die Kollision ist unverändert. Bei Zerstörung dunkeln sie zusammen mit dem Rumpf ab. [Vergleich](visual-style/albatross-vorher-nachher.jpg) · [Drop-Sequenz](DEPLOYMENT_SYSTEM.md)

## Fahrwerk 2026-11-25

Die vier Landebeine liefen durch die seitlichen Panzerschürzen, und der eingefahrene Fuß steckte in Schürze und Seitenverkleidung. Die Beine stehen jetzt vor und hinter den Triebwerksgondeln (x ±3,55, z ±4,7) außerhalb der Schürzen. Die Schürzen enden vor den Beinen und lassen so Fahrwerksschächte frei. Jeder Kolben gleitet in eine Hülse, die über Konsole, Oberarm und Diagonalstrebe am Rumpf hängt. Ausgefahren, eingefedert und eingefahren schneidet kein Teil mehr Rumpf, Schürze oder Triebwerk. Kollision und Landeablauf bleiben unverändert.

## Landezone und Kabinenboden 2026-11-25

Die Landezone wird im Gelände exakt auf Höhe 0 eingeebnet, und auch die Oberkante des Kabinenbodens lag bei 0. Betonscheibe und „LZ“-Markierung lagen ein bis zweieinhalb Zentimeter darüber und schienen durch den Boden des gelandeten Albatross. Die Platte an der Landezone ist entfernt. Die Markierungsplatten an den Relais bleiben. Der Kabinenboden liegt jetzt 2 cm über dem Gelände (`FLOOR_TOP` in `AlbatrossView`) und konkurriert nicht mehr mit ihm um die Tiefe. Operatoren stehen weiter auf Geländehöhe, die 2 cm fallen an den Stiefeln nicht auf. Die Landefüße steckten bisher 20 cm im Boden. Jetzt stehen sie auf dem Gelände und bleiben beim Einfedern dort.

## Startsequenz 2026-11-27

Fordert ein Operator in der Kabine mit **E** den Start an, läuft ein Countdown von **60 Sekunden** (`ALBATROSS.launchTicks`). Er ist bewusst kürzer als die 90 Sekunden des Ballons. Danach hebt der Albatross in zwei Sekunden ab (`LIFT`).

**An Bord statt Sichern (seit 2026-11-27).** Beim Albatross gibt es kein Sichern mehr. Der Server erkennt jeden Tick, wer lebend und verbunden in der Kabine steht (`inAlbatross`, Haltung egal). Diese Liste steht live in `extraction.securedIds`. Das HUD zeigt „an Bord 2/4“, die Truppkarten zeigen „An Bord“ oder „Nicht an Bord“. Wer die Kabine verlässt, um die Triebwerke zu verteidigen, kommt einfach zurück. Nur die Startanforderung prüft weiterhin die Haltung (stehen oder hocken). Der Ballon behält das Sichern am Seil.

**Startwarnung.** Zehn Sekunden vor dem Abheben (`ALBATROSS.spoolTicks`) blinken acht gelbe Warnleuchten im Lauflicht (auf jeder Triebwerkskappe und an den vier Dachecken) und das rote Heckwarnlicht. Die intakten Triebwerke zünden, steigern sich bis zum Abheben auf vollen Schub und wirbeln Staub auf. Zu hören ist dabei derselbe Raketenklang wie beim Bremsschub der Landung („Large Rocket Engine“ von Zovex, CC0): ein Loop aus dem gleichmäßigen Teil des Samples (`takeoff-burn`), der mit der Zündung einblendet, bis zum Abheben lauter wird und mit jeder zerstörten Düse leiser ist. Fällt die letzte Düse, nachdem die Triebwerke gezündet haben, laufen sie mit dem Ausklang des Samples hörbar aus; genauso nach dem Aufsetzen bei der Landung. Ein leer abfliegender Albatross entfernt sich hörbar. Vorher bleiben die Triebwerke kalt. Steht ein Operator nicht in der Kabine, zeigt das HUD „Nicht an Bord · Vor dem Start in die Kabine“, in den letzten zehn Sekunden „Sofort in die Kabine!“.

**Letzter Aufruf.** Läuft der Countdown ab und ist noch ein lebender, verbundener Operator draußen, verlängert der Albatross einmal um fünf Sekunden (`ALBATROSS.lastCallTicks`, Event `ExtractionLastCall`, `extraction.lastCallAt`). Der Pilot ruft „Go, go, go!“ über Funk, das HUD zeigt „Letzter Aufruf · Go, go, go!“, und die Warnleuchten blinken schneller. Danach hebt der Albatross mit allen ab, die an Bord sind. Gefallene und getrennte Operator werden nicht abgewartet.

**Leerer Abflug.** Ist auch nach dem letzten Aufruf niemand an Bord, startet der Albatross trotzdem, ohne Trupp (das HUD warnt im letzten Aufruf: „Niemand an Bord, der Albatross startet ohne euch“). Nach dem Abheben ist er weg (`DEPARTED`, Event `ExtractionCancelled` mit `reason: 'departed'`): Er kann nicht erneut angefordert werden, ist kein Angriffsziel mehr, seine Nachschubcontainer sind außer Betrieb, und Rumpf und Triebwerksgondeln kollidieren nicht mehr. Server und Client-Vorhersage wechseln dafür gemeinsam auf die Missionswelt ohne Schiff (`missionGround(world, false)`). Nur die Wegplanung der Gegner behält ihr beim Missionsstart gebautes Raster und umgeht die leere Landestelle weiterhin. Der Einsatz läuft weiter, die Operator müssen mit dem Ballon extrahieren.

**Alarm.** Die Startanforderung alarmiert den Schwarm wie die Ballonbake: Alarmhitze nach `threat.alertHeat.beaconBase` und `beaconPerLevel`, ein Bakengeräusch (132 m) am Schiff und der Extraktionsdruck des Encounter Directors (erste Verstärkung nach `extraction.initialPressureSeconds`, danach alle `pressureIntervalSeconds`, jeweils mit erneutem Bakengeräusch).

**Angriff auf die Triebwerke.** Während des Countdowns will der Schwarm das Schiff am Boden halten:

- Gegner in bis zu 36 m Entfernung, deren Gruppe alarmiert ist, greifen nur noch die Triebwerke an, nicht den Rumpf. Die Convicts verlieren ihren Zielvorrang, es gilt das nächste Ziel.
- Ein Gegner mit Operatorziel wechselt auf die Triebwerke, sobald eine intakte Düse näher ist als sein Operator. Damit er bei gleichem Abstand nicht hin- und herspringt, kehrt er erst zurück, wenn der Operator um den Faktor 1,4 näher ist. Ein Gegner, der bereits an einer Düse steht, bleibt also dort, bis er getötet wird. Einen Gegner auf dem Weg kann ein Operator, der sich ihm in den Weg stellt, auf sich ziehen.
- Durchbruchskäfer greifen wie bisher immer nur Düsen an.

**Abbruch.** Solange mindestens eine Düse intakt ist, läuft der Countdown weiter. Wird die letzte Düse zerstört, bricht der Start ab (Event `ExtractionCancelled`, `reason: 'grounded'`). Der Albatross ist dann flugunfähig (`DISABLED`) und kann nicht erneut angefordert werden. Die Operator müssen mit dem Ballon extrahieren. Ein zerstörter Rumpf bricht den Start ebenfalls ab. Ist nach dem letzten Aufruf niemand an Bord, fliegt der Albatross leer ab (siehe oben). Nach dem Abheben bricht nichts mehr ab.

**Feste Triebwerke.** Die vier Triebwerksgondeln sind jetzt Kollider (2,1 × 2,1 m, 3,3 m hoch, `ALBATROSS.pod`), im Einsatz wie im Hangar des Carriers. Operator, Convicts und Gegner laufen nicht mehr hindurch. Kabine, Rampe, Landeplätze und die Nachschubcontainer zwischen den Gondeln bleiben frei. Damit die Gegner die Düsen weiterhin treffen, hat jede Gondel drei Angriffspunkte (außen, Bug- bzw. Heckseite, Seite zur Lücke zwischen den Gondeln; `thrusterStrikePoints`). Sie liegen 0,5 m vor dem Kollider, außerhalb des Radius, um den die Gegner-Wegplanung Hindernisse aufbläht. Jeder Punkt beschädigt dieselbe Düse.

**HUD und Meldungen.** Das HUD zeigt Countdown, „an Bord“ und den Zustand der Triebwerke („Triebwerke unter Angriff“, „letzte Düse“). Zerstörte Düsen und ein abgebrochener Start erscheinen als Meldung mit Funkton; der letzte Aufruf steht als eigene Alarmzeile unter dem Countdown, damit keine Meldung die verbleibenden Sekunden verdeckt.

**Sprachdurchsage.** „Go, go, go!“ ist ein Platzhalter aus der Sprachsynthese flite (CMU, MIT-Lizenz, Stimme `cmu_us_rms`) mit Funkfilter und Squelch. Er liegt getrennt von der CC0-Effektbibliothek in `apps/client/public/voice/` und ist in `docs/voice-sources.json` mit Erzeugung und Prüfsummen verzeichnet. Für eine eigene Aufnahme die Dateien `callout-go.ogg` und `callout-go.mp3` ersetzen und die Prüfsummen im Manifest erneuern. Fehlt die Datei, spielt der Funkton.

**Musik.** Die Startanforderung startet „Last Stand“ als eigene Spannungskurve (`MUSIC_TRACKS.albatross`): Das Stück beginnt gedämpft (Tiefpass 900 Hz) und leiser (40 % des Pegels), öffnet sich über die 60 Sekunden gleichmäßig und erreicht beim Abheben vollen Klang und Pegel. Mit dem Missionsergebnis übernimmt die Ergebnismusik, bei einem Abbruch blendet das Stück in vier Sekunden aus. Spätere Beitritte steigen an der passenden Stelle der Kurve ein.

**Debug.** `takeoff` (Knopf „Albatross-Start vorspulen“) kürzt einen laufenden Countdown auf die letzten zehn Sekunden.

Tests: `apps/server/test/albatross-takeoff.test.ts` (Countdown und Alarm, Erkennung an Bord, letzter Aufruf, leerer Abflug, feste Gondeln im Einsatz und im Hangar, Angriffspunkte aller vier Düsen, Abbruch erst bei der letzten Düse, Zielwahl der Gegner), Musikkurve in `apps/client/test/deployment-presentation.test.ts`.
