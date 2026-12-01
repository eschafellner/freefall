# Waffen-Audio

Die Kestrel AR-01 und die P-01 verwenden jeweils zwei Nahaufnahmen und eine eigene Distanzaufnahme. Ein gültiger Schuss startet eine kurze Einmalwiedergabe. Distanzübergänge überblenden zwei Aufnahmen innerhalb derselben Stimme. Tonhöhe ±2 % und Pegel ±4 % variieren pro Schuss. Die Aufnahme trägt Transiente, Waffenmechanik und Ausklang. Ein zusätzliches, leises Metall-Foley begleitet gelegentlich lokale Kestrel-Hülsen auf harten Oberflächen.

## Tiefe und Druck

Die kurzen Nahaufnahmen tragen den Knall, aber kaum Druck. Ohne Zusatz lag der Anteil unter 150 Hz rund 19 dB unter dem Gesamtpegel. Darum hebt ein Low-Shelf bei 170 Hz jede Schussaufnahme an: um 3,5 dB nah, um 60 % davon in der Distanzaufnahme. Zusätzlich legt `WeaponAudio.body` innerhalb derselben Stimme eine synthetische Tiefe darunter:

- Ein gesättigter, fallender Sinus gibt den Punch. Seine Obertöne bleiben auch auf kleinen Lautsprechern hörbar.
- Ein sauberer Sinus liefert den Sub.
- Tiefpassgefiltertes Rauschen bildet den Mündungsdruck.
- In der Ferne bleibt nur ein weicher, dumpfer Nachhall.

Grundfrequenz und Stärke kommen pro Waffe aus `combat.json › audio.weapons.*.bodyHz/bodyGain`. Schwere Waffen (Cerberus, Kaibal) klingen dadurch tiefer und länger als Pistole und MP-99. Den Gesamtanteil steuert `SHOT_BODY_MIX` in [WeaponAudio.ts](../apps/client/src/audio/WeaponAudio.ts). Alle Schichten enden innerhalb der reservierten Stimmlänge. Das Stimmenbudget ändert sich deshalb nicht. Im Offline-Render einer Kestrel-Salve steigt der Anteil unter 150 Hz um etwa 16 dB, die Spitzen bleiben mit −9 dBFS unter dem Master-Limiter.

## Ereignisse und Lebenszyklus

- Lokale Schüsse nutzen `Game.predictShot`. Ein Echo einer bereits hörbaren Vorhersage erzeugt keinen zweiten Klang. Schüsse, die vor dem Laden des Samples vorausgesagt wurden, können bei rechtzeitiger Bestätigung aus der vorhandenen Aufnahme erklingen.
- Fremde Schüsse, einschließlich Convict-Schüsse, nutzen die bestätigte Schussposition und den Wiedergabezeitpunkt der Waffenpose. Die Zulassung nutzt die vorhandene, begrenzte Schusshistorie.
- Entnahme, Insertion und Waffenwechsel folgen bestätigten Spieler-Snapshots. Remote-Handhabung folgt der vorhandenen Pose-Timeline. Die Pistolenaufnahme verbindet Insertion und Schlittenrücklauf. Das Kestrel-Abschlussgeräusch folgt dem bestätigten Übergang zu `READY`. Abbruch und Zurückweisung können keinen späteren Schritt aus einer vorab terminierten Reload-Sequenz auslösen.
- Disconnect, Szenengrenze und Audio-Deaktivierung lösen die gehaltenen Stimmen und die Handhabungsbasis. Ein neu eingelesener Snapshot spielt alte Phasen nicht nach. Die Initialisierung per Nutzergeste startet auch das Laden der kleinen Waffenbank.
- Granaten, Nahkampf, Nachschub und Explosionen behalten ihre bestehenden Quellen und Routen. Die Spielmechanik liest die serverseitigen Eingaben und Zustände wie bisher.

## Entfernung, Planeten und Mischung

Das Audio folgt Mündung, Entfernung und Hörerausrichtung. Die Hörweite beträgt 150 m, der Pegel folgt `1 / (1 + d / 14)`. Zwischen 22 und 95 m gehen Nahaufnahmen in Distanzaufnahmen über. Die akustische Laufzeit folgt 343 m/s bis zum Wiedergabelimit von 115 ms. Das Limit hält vorgeplante Klänge im bestehenden Stimmenbudget.

Planetare Profile gewichten den bestehenden Hall-Send und Tiefpass unterschiedlich. Grüne Ebene nutzt einen offenen Ausklang, die Wüste etwas stärkere Reflexion, Eis einen helleren Fernklang und Wald stärker gedämpfte Ferne. Carrier und Arena verwenden ihre etablierten Raumprofile. Die Akustikparameter liegen im Client-Katalog.

Der bestehende Mixer verwaltet 28 Stimmen und vier pro Quelle. Schnell feuernde Waffen dürfen über `WeaponRecordings.voices` mehr halten, die Maschinenpistolen acht ([SUBMACHINE_GUNS](SUBMACHINE_GUNS.md#ton)). Nahe Waffenstimmen haben höhere Priorität als entbehrliche Details. Gefahren und UI-Signale behalten ihre reservierten Plätze. Master-Limiter, Stummschaltung und Lautstärkeregler gelten auch für die Waffenaufnahmen. F2 zeigt Wiedergaben für lokale und entfernte Waffen, Handhabung, fehlende Puffer, Stimmen, Ladezeit und PCM-Cache.

[Ausgangsinventar](WEAPON_AUDIO_INVENTORY_7_9A.md) · [Aufnahmen, Lizenz und Abnahme](WEAPON_AUDIO_7_9A.md)
