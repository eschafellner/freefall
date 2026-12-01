# Taktikausrüstung

Stand 01.12.2026: umgesetzt (TA-1 bis TA-5, dazu MULE und Verstärkung), Abnahme in Teilen offen (siehe unten). Ein erweiterbares, servervalidiertes System für taktische Unterstützung. Eingabe über ein Muster auf einem 3×3-Feld statt über Tastenfolgen, Zielbestimmung mit der Pfeilpistole OBD-7 „Dart“ (Orbital Beacon Designator). Geräte: **Orbitalschlag** (je Operator), **MULE** und **Verstärkung** (Teamgeräte mit gemeinsamem Countdown) und das **Sperrfeuer** aus dem Funkfenster ([Relaisstation](RELAISSTATION.md)). T und F sind entfallen.

## Bedienung

1. **STRG** (`TACTICAL_PAD`, neu belegbar) öffnet das Eingabefeld, ein zweiter Druck schließt es. STRG muss nicht gehalten werden, damit Strg+W beim Laufen nicht den Tab schließt. Im Vollbild sperrt der Client zusätzlich die Tastatur (Keyboard Lock, nur Chromium).
2. Solange das Feld offen ist, kann der Operator **gehen**, aber nicht sprinten oder feuern. Die **Kamera steht**, die Maus führt einen eigenen Cursor über das Feld.
3. Das Feld zeigt neun runde Punkte, nummeriert wie auf einer Telefontastatur:

   ```
   1 2 3
   4 5 6
   7 8 9
   ```

   Daneben steht eine **kleine Liste** der verfügbaren Geräte: Name, Muster als Minidiagramm und Zustand (bereit, Cooldown oder Teamcountdown mm:ss, Ladungen ×n, keine Ladung; Verstärkung: „n gefallen“ oder „kein Bedarf“).
4. **LMB halten und ziehen:** Jeder berührte Punkt wird angewählt, eine Linie verbindet die Punkte. Beim **Loslassen** schickt der Client die Punktfolge an den Server.
5. **Falsches Muster:** Der Server meldet es, das Feld zeigt eine Fehlermeldung, und das Muster kann sofort neu gezeichnet werden. Es gibt keine Sperre.
6. **Richtiges Muster:** Das Feld schließt sich, und der Operator zieht die OBD-7. Mit LMB feuert er den Pfeil, RMB zielt. STRG bricht ab. Nach **15 s** ohne Schuss wird die Pistole weggesteckt. Abbruch und Zeitablauf kosten weder Cooldown noch Ladung. Nach dem Schuss nimmt der Operator wieder seine Waffe.

### Musterregeln

- Mindestens **5 Punkte**, jeder Punkt höchstens einmal. Die **Reihenfolge zählt**: 7-4-1-2-3 ist nicht 3-2-1-4-7.
- **Es wird nichts automatisch ergänzt.** Ins Muster kommt nur, was der Cursor tatsächlich berührt. Damit schnelle Striche keinen Punkt verlieren, prüft der Client die Strecke zwischen zwei Mausproben gegen die Kreise und nicht nur die Cursorposition. Wer von 7 nach 1 zieht, berührt also 4 und wählt es an.
- Daraus folgt: Ein Muster im Katalog darf keinen Schritt enthalten, der über einen noch nicht angewählten Punkt führt. Es wäre nicht zeichenbar. Das Schema prüft das beim Laden.
- Kein Muster darf doppelt vergeben sein.

| Gerät | Muster | Form |
| --- | --- | --- |
| Orbitalschlag | 7-4-1-2-3 | links hoch, oben quer (Γ) |
| MULE (Nachschub) | 1-4-7-8-9 | links runter, unten quer (L) |
| Sperrfeuer | 1-5-9-6-3 | Diagonale, rechts hoch |
| Verstärkung | 1-2-3-5-8 | oben quer, Mitte runter (T) |

## Pfeilpistole OBD-7 „Dart“

- Der Pfeil ist ein sichtbares Geschoss mit **100 m/s** und leichter Flugbahn (Normalschwerkraft, auf 80 m etwa 3 m Fall). Der Server simuliert den Flug in festen Schritten wie bei der Granate und prüft Gelände, Hindernisse, Strukturen, Nester und Gegner per Segment. Operatoren und Convicts durchfliegt er.
- **Gelände oder Hindernis:** Der Pfeil steckt, und sein Ort ist das Ziel.
- **Gegner:** Der Pfeil steckt im Gegner und bewegt sich mit ihm. **Ziel ist der Ort, an dem der Gegner beim Treffer stand.** Der Einschlag folgt ihm nicht.
- **Freier Himmel:** Liegt über dem Ziel ein Hindernis, gibt es keinen Abruf. Der Operator erhält eine Meldung.
- Die Leuchtmarke am Pfeil ist für alle sichtbar und blinkt bis zum Einschlag.

## Orbitalschlag

| Wert | |
| --- | --- |
| Vorlauf | 3 s nach dem Steckenbleiben des Pfeils |
| Innerer Radius | 3 m: 3500 Schaden, Penetration 5 |
| Äußerer Radius | 3–12 m linear von 100 % auf 20 %, jenseits von 12 m null |
| Deckung | blockiert wie bei der Granate (Sichtlinie am Boden vom Einschlagpunkt) |
| Strukturen, Nester, Wucherungen | voller Faktor 1 |
| Operatoren und Convicts | bestehende Schadensregeln (`damagePolicy` 30 %, dann Körperpanzerung). Im 12-m-Radius tödlich, so gewollt und nach Tests anpassbar |
| Cooldown | 90 s je Operator, **Start beim Schuss** |
| Ladungen | unbegrenzt |
| Verfügbar | nur im Einsatz (nicht auf dem Träger, nicht in der Arena), vorerst für jeden Operator |

Die Abnahmekurve kommt als zweite Form zu `blastDamage`: `{ innerRadius, outerRadius, edgeFraction }`. Der Schaden läuft unverändert über `resolveDamage` (Rüstungsklasse, Resistenz, Beziehung, Körperpanzerung) und das `blast`-Ereignis.

## MULE – Modular Utility Logistics Equipment

Bewusst überzeichnet: Ein echter 40-Fuß-Schiffscontainer fällt stumpf vom Himmel.

| Wert | |
| --- | --- |
| Muster | 1-4-7-8-9 |
| Vorlauf | 5 s nach dem Steckenbleiben des Pfeils; die letzten 1,3 s ist der Container im Sturz zu sehen (aus 220 m) |
| Maße | 12,19 × 2,44 × 2,59 m, Längsachse entlang der Schussrichtung (auf x oder z gerundet, Hindernisse sind achsenparallel) |
| Aufschlag | tötet alles in der Grundfläche plus 0,5 m: Gegner jeder Größe, Operator (Freundbeschuss wie beim Orbitalschlag), Nester und Wucherungen. Keine Explosion. Ein gerade geschützter Operator wird an die Längsseite geschoben |
| Platz | Gelände unter der Grundfläche höchstens 1,5 m Höhenunterschied, 0,3 m Abstand zu Hindernissen, freier Himmel über allen Ecken. Sonst „Kein ebener, freier Platz“, Countdown zurück |
| Danach | bleibt bis Einsatzende als Deckung liegen (Hindernis für Bewegung, Schüsse, Kamera, Pfeile). Nach 1,5 s klappen beide Längswände als Rampen auf, die Lampen springen von Rot auf Grün |
| Vorräte | an der Längsseite E: volle Magazine, Granaten und Stims bis zur Tragegrenze, gleiche Aufnahmedauer wie am Albatross. **Jeder Operator zweimal**, der Trupp also höchstens achtmal; niemand streitet um die Vorräte |
| Countdown | 150 s für den Trupp, Start beim Schuss. Ein Relais mit Nachschub-Grant setzt ihn zurück |
| Klang | tiefes Anflugrauschen, Aufschlag aus Blech und Boden (`slam`, bis 200 m), Knarren und Aufschlagen der Wände (`clank`), Bodenbeben bis 60 m |

## Verstärkung

Der Name des Spiels kommt zur Geltung: Gefallene springen hoch über der Marke ab.

| Wert | |
| --- | --- |
| Muster | 1-2-3-5-8 |
| Voraussetzung | mindestens ein gefallener Operator im Einsatz (verbunden). Sonst „Keine Verstärkung nötig“, ohne Kosten |
| Ablauf | Alle Gefallenen springen sofort ab, verteilt im Abstand von 3 m um die Marke, voll aufgefüllt wie zu Missionsbeginn (neues Leben). Was sie beim Tod trugen, bleibt am Todesort |
| Fall | 6 s aus etwa 240 m: Absprung mit 25 m/s, freier Fall bis etwa 52 m/s, 1,1 s vor dem Boden zündet das Bremsjetpack und bremst auf 2 m/s. Bäuchlings im freien Fall, aufrecht beim Bremsen |
| Lenken | leicht variabel: WASD relativ zum Blick, 3,5 m/s, höchstens 10 m vom zugewiesenen Landepunkt. Die Kamera ist frei |
| Schutz | im Fall unverwundbar und kein Ziel für den Schwarm, nach der Landung der übliche Respawn-Schutz |
| Landung | tötet kleinere Gegner (Schabe, Jäger) im Umkreis von 3 m; Durchbruchskäfer und Assaultbreaker überleben. Wer in ein Hindernis gelenkt hat, setzt am nächsten freien Punkt auf |
| Jetpack | fällt nach der Landung vom Rücken, bleibt 30 s liegen. Danach normale Steuerung |
| Countdown | 120 s für den Trupp, Start beim Schuss |
| Klang | Fahrtwind für den Fallenden (`freefall`), Bremsjetpack (`landing-burn`) für alle in der Nähe |

Sind alle Operator tot, endet der Einsatz wie bisher. Der Albatross bleibt das zentrale Element von Landung und Extraktion (Entscheidung 01.12.2026, kein Absprung zu Missionsbeginn).

## Datenmodell

Der Katalog `TACTICAL` steht vorerst in `packages/shared/src/definitions/tactical.ts`, wie die Werte des Funkfensters (`SUPPORT`). Das Modul prüft ihn beim Laden (`tacticalCatalogIssues`): Mindestlänge, Zeichenbarkeit, Eindeutigkeit und gültige Wirkung. Der Umzug in die Balance-Registry (`tactical.json` mit Schema und Hash) folgt mit der Auswahl in der Rüstkammer, damit sich der Balance-Hash nicht vorher ändert. Jedes Gerät hat:

- `id`, `displayName`, `pattern` (5–9 Punkte)
- `delaySeconds`
- `pool`: `operator` (eigener Cooldown), `squad` (Truppvorrat aus Relaiszielen, Sperrfeuer) oder `team` (gemeinsamer Countdown `cooldownSeconds` für den Trupp, MULE und Verstärkung)
- `cooldownSeconds`
- `charges`: unbegrenzt, fest je Einsatz oder durch Missionsziele vergeben
- `effect`: `strike` (Einzelgeschoss mit Radien, Schaden und Penetration), `barrage` (Salve), `container` (MULE) oder `reinforcement` (Verstärkung).

Maße, Reichweiten und die Fallkurve stehen in `packages/shared/src/definitions/tacticalDrops.ts` (`MULE`, `REINFORCEMENT`, `dropAltitude`, `muleObstacle`, `muleInReach`) und gelten gleich für Server und Client.

Die Pfeilpistole steht in `DESIGNATOR` (100 m/s, 9,81 m/s², 1,5 s Flugzeit, 0,35 s Ziehen, 15 s gezogen). Vorerst bekommt jeder Operator den Orbitalschlag (`DEFAULT_TACTICAL`); MULE und Verstärkung stehen dem ganzen Trupp zur Verfügung, das Sperrfeuer über Relaisziele (`SQUAD_TACTICAL`). **Später:** bis zu 2 eigene Geräte je Operator, wählbar in der Rüstkammer.

## Server

- `TacticalSystem` (`apps/server/src/mission/Tactical.ts`), neu je Einsatz, mit einer Zustandsmaschine je Operator: bereit → `pad` → `armed` → bereit. Tod, Lebenswechsel (Landung, Platzierung), Verbindungsabbruch und die Extraktion (`canMove`) schließen Feld und Pistole; Cooldowns bleiben.
- **Eingaben:** `PlayerInput.tactical` (`open`/`close`, nur mit Lebensnummer) wird beim Empfang verarbeitet, vor der Bewegung (`Battlefield.tacticalInput`). Solange das Feld offen ist, setzt der Server Sprint und Abzug jedes Inputs auf false; der Client schickt sie ohnehin nicht, die Vorhersage bleibt deckungsgleich. Das Muster kommt als Nachricht `tactical-pattern` `{ pattern, life }`. Der Pfeil fliegt auf eine neue Betätigung von `fire` im Zustand `armed` nach der Ziehzeit.
- **Je Tick** (`Battlefield.updateTactical`, vor Ausrüstung und Waffe): Feld offen oder Pistole gezogen halten Waffe, Nachladen auf gehaltenen Abzug und Ausrüstung zurück. Nach dem Pfeil feuert ein weiter gehaltener Abzug die Waffe erst nach dem Loslassen (Client gleich).
- **Pfeil:** Bahn in festen Schritten, Segmenttests gegen Gelände, Hindernisse, Gegner (`enemyRayDistance`, dieselben Trefferzonen wie Geschosse) und Nester/Wucherungen (`CombatTargets`). Richtung von der Mündung auf den Punkt unter dem Fadenkreuz. Freier Himmel: senkrechter Strahl über dem Ziel, knapp vor der getroffenen Fläche, gegen Hindernisse (Bögen mit `bottom`); Gelände ist ein Höhenfeld ohne Überhänge.
- **Abrufe** laufen über `SupportSystem` (`Support.ts`): Truppladungen und Funkabstand (`blocker`, `consume`, `refund`), Abrufe mit Gerät, Ziel und optionaler Höhe (`call`), Wirkung bei Ankunft. Der Orbitalschlag fällt über `Grenades.drop` mit `EffectiveGrenade.strike`: Abnahme `strikeFalloff`, Deckung über die Sichtlinie vom Einschlagpunkt (0,6 m darüber, `clearWorldLine`), `structureDamageMultipliers` leer (Nester voller Faktor), Missionsstrukturen mit `structureFactor` 1. Schaden, Beziehung (30 % auf Operator), Rüstung und Ereignisse wie bei Granaten.
- **Teamgeräte:** `SupportSystem` führt neben den Ladungen die Teamcountdowns (`consume` liefert ein Token, `refund` gibt genau das zurück). Der MULE braucht beim Steckenbleiben eine ebene, freie Grundfläche (`Tactical.placeContainer`), die Verstärkung gefallene Operator (`fallen`); `begin` lässt sie sofort abspringen.
- **MULE:** `MissionInstance.landMule` tötet in der Grundfläche, dann führt `MuleDepot` (`Mule.ts`) den Container: Kollider in der Missionsoberfläche (`surface` hängt die Container an, die Routenplanung der Gegner behält ihr Raster), Zugriffe je Operator und gesamt. `ResupplyRouter` verteilt die Aufnahme auf MULE (`mule-<id>`) und die Container am Albatross.
- **Verstärkung:** `reinforce` belebt mit `respawnPlayer`, setzt `PlayerState.drop` { start, land } und den Schutz bis zur Landung. Solange der Operator fällt, ist `canMove` false (keine Bewegung, Waffe, Interaktion, Taktikausrüstung; kein Ziel), Inputs kommen aber an: `updateDrops` lenkt je Tick und landet zum Abruf-Tick (`land`: freier Punkt, kleinere Gegner tot, `drop.at` für das Jetpack).
- **Rückmeldecodes** (`TACTICAL_FEEDBACK`, über `mission-feedback`): `tactical-wrong`, `-cooldown`, `-team-cooldown`, `-no-charge`, `-radio-busy`, `-busy`, `-unavailable`, `-armed`, `-expired`, `-called`, `-miss`, `-no-sky`, `-no-ground`, `-no-fallen`; am MULE `mule-closed`, `mule-used`, `mule-empty`.
- **Snapshot:** `PlayerState.tactical` (Zustand, Gerät, Bereitschaft, laufende eigene Cooldowns), `PlayerState.drop` (Verstärkung), `PlayersSnapshot.darts` (Abschuss solange er fliegt, Lage, Steckzeit, Gegner-ID, `void`), Kampfereignis `dart` für das Abschussgeräusch. Abrufe stehen in `MissionSnapshot.support.calls` (MULE mit `axis`, Verstärkung mit `operators`), Teamcountdowns in `support.cooldowns`, gelandete Container in `support.mules`.

## Client

- Bindung `TACTICAL_PAD` (STRG links, neu belegbar). `SUPPORT_SUPPLY`/`SUPPORT_BARRAGE` sind entfallen; alte gespeicherte Belegungen werden beim Laden verworfen. Im Vollbild sperrt Keyboard Lock zusätzlich W, T und N (Strg+W/T/N).
- `TacticalController` (`apps/client/src/game`) hält den lokalen Zustand, schickt Befehle und Muster und gleicht nach 0,6 s mit dem eigenen Snapshot ab (verlorene Antwort, Tod, Ablauf). Verlust der Mauserfassung (Esc) schließt das Feld.
- `TacticalPad` (`apps/client/src/ui`): eigene DOM-Ebene mit SVG-Raster, Cursor aus `movementX/Y`, Strecke-gegen-Kreis-Test (`strokeHits`), Geräteliste mit Minimuster und Zustand, Fehlermeldung mit Restzeit. Das Fadenkreuz ist bei offenem Feld ausgeblendet.
- HUD: Zeile „STRG Taktikausrüstung“ unter der Ausrüstung (eigene Geräte, Truppgeräte mit Ladung), Hinweis der gezogenen OBD-7 unter dem Fadenkreuz, Funkfensterzeile mit Abrufen und Einschlagzeit.
- Modell: Feld offen senkt die Waffe, gezogene OBD-7 zeigt die Pistole mit glühender Marke (lokal sofort, für andere aus dem Snapshot).
- Welt (`TacticalView`, `SupportView`): Pfeil im Flug (Bahn aus dem Abschuss), blinkende Leuchtmarke am Ziel, Warnringe 12 m und 3 m, roter Leitstrahl in den Himmel, in der letzten halben Sekunde das herabstürzende Geschoss; beim Einschlag zusätzlich zur Granatenexplosion Lichtsäule, Blitz, Druckring, Feuerkuppel und Rauchpilz sowie eine Erschütterung bis 75 m. Die Effekte zeichnen nach dem Planetenhimmel (`renderOrder` 110), sonst übermalt der transparente Wolkenhimmel sie.
- MULE: blaue Grundfläche und Leitstrahl, Schatten, der beim Sturz dunkler wird, der fallende Container, Staubring und Bodenbeben beim Aufschlag, aufklappende Wände mit Wellblech und Schablonenschrift, Ladung aus Kisten. Die Container sind auch in der Vorhersage, der Kamera und dem Fadenkreuz Hindernisse (`missionGround` mit `extra`). Hinweis an der Taste: „MULE · voll auffüllen · 2/2“.
- Verstärkung: Die Prediction ruht im Fall und hebt die sichtbare Position um `dropAltitude` an (die Kamera fällt mit). Modelle im Fall bäuchlings mit Bremsjetpack, beim Bremsen aufrecht mit Schubflammen; `DropView` legt das abgeworfene Jetpack ab, dazu ein Staubring. Hinweise: „Verstärkung · freier Fall · Landung in n s · WASD lenkt leicht“ und für Gefallene „Ein Kamerad holt dich mit Verstärkung zurück · STRG 1-2-3-5-8“. Ohne Leitstrahl: Die Fallenden selbst markieren die Landestelle.
- Klang (nach dem ersten Hörtest am 01.12.2026 dumpfer und wuchtiger): dumpfes Druckluft-„Plopp“ der OBD-7, tiefes fernes Rauschen beim Abschuss aus dem Orbit, tiefes, anschwellendes Brausen im Anflug statt Pfeifen (`descent`, bis 320 m), martialischer Einschlag mit Überschallknall, gesättigtem Tiefbass, stark verlangsamtem Geschützdonner, Geländeecho, Grollen und nachregnendem Erdreich (`WeaponAudio.orbitalImpact`).

## Tests und Spieltest

- `apps/server/test/tactical-equipment.test.ts`: Katalog und Musterregeln, Schadenskurve und Deckung, Strukturfaktor, Feld (Sprint, Feuer, Ausrüstung gesperrt; falsches Muster; Lebensnummer), voller Orbitalschlag (Pfeil, 3 s, 12 m, Gegner innen/außen, tödlicher Freundbeschuss, Cooldown ab Schuss), Pfeil im Gegner, Fehlschuss und Himmel versperrt (Rückgabe), Abbruch/Ablauf/Tod, Snapshot und Eingabeprüfung.
- `apps/server/test/tactical-drops.test.ts`: Fallkurve; MULE: Aufschlag tötet Schabe, Assaultbreaker, Kamerad und Nest, Nachbar überlebt, Kollider, Bewegung blockiert, Teamcountdown; Wände öffnen, zweimal voll auffüllen, acht für den Trupp; kein Platz gibt den Countdown zurück. Verstärkung: kein Bedarf, Absprung mit neuem Leben, Verteilung, kein Ziel im Fall, Lenken höchstens 10 m, Landung tötet Schabe und Jäger, nicht den Assaultbreaker, Schutz, Laufen danach, Jetpack verschwindet.
- `apps/server/test/relay-station.test.ts`: MULE und Sperrfeuer über Muster und Pfeil; Relais-Grant setzt den MULE-Countdown zurück.
- `apps/client/test/tactical-equipment.test.ts`: Strichtreffer, Geräteliste, Zustandswechsel des Controllers, Abgleich mit dem Snapshot, HUD-Zeilen.
- `scripts/playtest-drops.mjs [Ausgabe] [Planet]` (`ANGLE=gl`): MULE mit Grundfläche, Sturz, Aufschlag, Wänden, Hinweis und Auffüllen; eigener Fall als Verstärkung (Blick nach unten, Bremsen, Landung, Jetpack); Kamerad im Fall aus 7 m.
- `scripts/playtest-tactical.mjs [Ausgabe] [Planet]` (`ANGLE=gl` für die echte GPU): STRG, falsches und richtiges Muster mit der Maus, OBD-7, Leitstrahl, Anflug, Einschlag, Rauchpilz, Cooldown im Feld; protokolliert Treffer und überlebende Gegner.

## Stufen

| Stufe | Inhalt | Abnahme |
| --- | --- | --- |
| TA-1 | Gemeinsamer Teil: Katalog, Schema, Musterregeln (Zeichenbarkeit, Eindeutigkeit), Abnahmekurve, Typen, Nachrichten | Tests der Musterregeln und der Kurve (0/3/7,5/12/12,01 m) |
| TA-2 | Server: Zustandsmaschine, Musterprüfung, Pfeilflug, Haftziel, freier Himmel, Einschlag über den Explosionspfad, Cooldown und Ladungen, Umzug von Nachschub und Sperrfeuer | Servertests zu jedem Ablehnungscode, Gegner-, Nest-, Struktur- und Operatortreffer, Deckung, Mehrspieler-Synchronisation, Golden Trace |
| TA-3 | Client-Eingabe und Oberfläche: STRG, Feld, Geräteliste, Fehlermeldung, HUD, Bindungen | Browser-Spieltest: Muster zeichnen, Fehleingabe, Abbruch, Timeout |
| TA-4 | Darstellung und Klang: Pistole, Pfeil, Leuchtmarke, Orbitalgeschoss, Einschlag | Sicht- und Hörtest, Leistung bei Einschlag inmitten einer Horde |
| TA-5 | Dokumentation (Equipment, Relaisstation, Balance-Katalog), Abnahme | alle Tests grün, Spieltest mit 2 Clients |

## Entschieden (01.12.2026)

1. **Pfeil ohne gültiges Ziel** (kein Treffer innerhalb der Flugzeit oder kein freier Himmel): Cooldown und Ladung werden zurückgegeben.
2. **Muster:** Nachschubabwurf 1-4-7-8-9, Sperrfeuer 1-5-9-6-3, wie vorgeschlagen.
3. **Pfeil in einem Nest oder einer Struktur:** Das Ziel ist der Trefferpunkt.
4. **Klang** nach dem ersten Hörtest: Schuss und Anflug dumpfer, Einschlag martialischer.
5. **MULE und Verstärkung** (Vorschläge 1–17 so angenommen): Teamgeräte mit gemeinsamem Countdown ohne Relais-Ladungen (MULE 150 s, Verstärkung 120 s), das Sperrfeuer bleibt an die Relais gebunden. MULE 1-4-7-8-9, 5 s Vorlauf, längs zur Schussrichtung, tötet alles darunter einschließlich Nestern, braucht ebenen freien Platz, bleibt als Deckung liegen, Wände klappen nach 1,5 s auf; Variante A: jeder Operator zweimal voll auffüllen (Trupp höchstens acht). Verstärkung 1-2-3-5-8, alle Gefallenen zusammen, rund 240 m und 6 s Fall, leicht lenkbar, voll aufgefüllt, im Fall unverwundbar, Landung tötet kleinere Gegner, Jetpack 30 s am Boden, ohne Bestätigung.
6. **Kein Absprung zu Missionsbeginn:** Der Albatross bleibt zentrales Element von Landung und Extraktion.

## Offene Punkte (Stand 01.12.2026)

**Abnahme der jetzigen Umsetzung**

1. Spieltest mit zwei Clients über das Netz: Leuchtmarke, Leitstrahl, Einschlag, MULE und Verstärkung beim zweiten Operator. Der Server ist mit mehreren Operatoren getestet, die Darstellung mit einem Client (der Kamerad im Browser-Spieltest ist ein Server-Operator).
2. Hörtest: Orbitalschlag nach der Überarbeitung, dazu die neuen Klänge von MULE (`slam`, `clank`) und Verstärkung (`freefall`, Bremsjetpack). Alle Klänge spielt „Zielklänge anhören“ in den Audio-Einstellungen nacheinander.
3. Leistung bei einem Einschlag inmitten einer großen Horde (echte GPU).
4. Nesttreffer im Orbitalschlag: gleicher Pfad wie Granaten (`onBlast`), aber nicht eigens getestet. (Der MULE ist mit Nest getestet.)
5. Nahaufnahme der gezogenen OBD-7, des fliegenden Pfeils und der Fallpose von außen (bäuchlings ist nur aus der eigenen Kamera zu sehen).
6. Gegner und MULE: Die Routenplanung der Gegner kennt den Container nicht (wie beim abgeflogenen Albatross bleibt ihr Raster). Sie stoßen an ihn und rutschen entlang; ob sie hängen bleiben, zeigt erst ein Test mit großer Horde.

**Ausbau (vereinbart)**

7. Auswahl von bis zu zwei eigenen Geräten in der Rüstkammer, Katalog in die Balance-Registry.
8. Eigene Modelle: OBD-7 (vorerst die Dienstpistole mit glühender Marke), MULE-Container und Bremsjetpack (vorerst Grundformen), Unterarmterminal beim Zeichnen, Fallpose mit ausgebreiteten Armen.
9. Gamepad-Eingabe für das Feld.

**Werte nach echten Tests**

10. Freundbeschuss (Orbitalschlag im 12-m-Radius und MULE derzeit tödlich, so gewollt), Cooldowns und Teamcountdowns (90/150/120 s), Vorläufe, Reichweite und Flugbahn des Pfeils, Fallhöhe und Lenkradius der Verstärkung.
