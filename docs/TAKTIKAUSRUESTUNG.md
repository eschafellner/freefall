# Taktikausrüstung

Stand 01.12.2026: umgesetzt (TA-1 bis TA-5), Abnahme in Teilen offen (siehe unten). Ein erweiterbares, servervalidiertes System für taktische Unterstützung. Eingabe über ein Muster auf einem 3×3-Feld statt über Tastenfolgen, Zielbestimmung mit der Pfeilpistole OBD-7 „Dart“ (Orbital Beacon Designator). Erstes Gerät: **Orbitalschlag**. Nachschubabwurf und Sperrfeuer aus dem Funkfenster ([Relaisstation](RELAISSTATION.md)) ziehen in dasselbe System um, T und F entfallen.

## Bedienung

1. **STRG** (`TACTICAL_PAD`, neu belegbar) öffnet das Eingabefeld, ein zweiter Druck schließt es. STRG muss nicht gehalten werden, damit Strg+W beim Laufen nicht den Tab schließt. Im Vollbild sperrt der Client zusätzlich die Tastatur (Keyboard Lock, nur Chromium).
2. Solange das Feld offen ist, kann der Operator **gehen**, aber nicht sprinten oder feuern. Die **Kamera steht**, die Maus führt einen eigenen Cursor über das Feld.
3. Das Feld zeigt neun runde Punkte, nummeriert wie auf einer Telefontastatur:

   ```
   1 2 3
   4 5 6
   7 8 9
   ```

   Daneben steht eine **kleine Liste** der verfügbaren Geräte: Name, Muster als Minidiagramm und Zustand (bereit, Cooldown mm:ss, Ladungen ×n, keine Ladung).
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
| Nachschubabwurf | 1-4-7-8-9 | links runter, unten quer (L) |
| Sperrfeuer | 1-5-9-6-3 | Diagonale, rechts hoch |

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

## Datenmodell

Der Katalog `TACTICAL` steht vorerst in `packages/shared/src/definitions/tactical.ts`, wie die Werte des Funkfensters (`SUPPORT`). Das Modul prüft ihn beim Laden (`tacticalCatalogIssues`): Mindestlänge, Zeichenbarkeit, Eindeutigkeit und gültige Wirkung. Der Umzug in die Balance-Registry (`tactical.json` mit Schema und Hash) folgt mit der Auswahl in der Rüstkammer, damit sich der Balance-Hash nicht vorher ändert. Jedes Gerät hat:

- `id`, `displayName`, `pattern` (5–9 Punkte)
- `delaySeconds`
- `pool`: `operator` (eigener Cooldown, eigene Ladungen) oder `squad` (Truppvorrat und Truppcountdown, für Nachschub, Sperrfeuer und später Verstärkung)
- `cooldownSeconds`
- `charges`: unbegrenzt, fest je Einsatz oder durch Missionsziele vergeben
- `effect`: `strike` (Einzelgeschoss mit Radien, Schaden und Penetration), `barrage` (Salve) oder `supply` (Kapsel). Spätere Arten wie `reinforce` (Wiedereinstieg) kommen hier hinzu.

Die Pfeilpistole steht in `DESIGNATOR` (100 m/s, 9,81 m/s², 1,5 s Flugzeit, 0,35 s Ziehen, 15 s gezogen). Vorerst bekommt jeder Operator den Orbitalschlag (`DEFAULT_TACTICAL`), die Truppgeräte (`SQUAD_TACTICAL`) kommen über Relaisziele. Später steht im Loadout, wer welche Geräte trägt. **Später:** bis zu 2 Geräte je Operator, wählbar in der Rüstkammer. Nachschub und Verstärkung werden dann Truppgeräte mit Teamcountdown. Diese Ausbaustufe ist offen, das Modell trägt sie bereits.

## Server

- `TacticalSystem` (`apps/server/src/mission/Tactical.ts`), neu je Einsatz, mit einer Zustandsmaschine je Operator: bereit → `pad` → `armed` → bereit. Tod, Lebenswechsel (Landung, Platzierung), Verbindungsabbruch und die Extraktion (`canMove`) schließen Feld und Pistole; Cooldowns bleiben.
- **Eingaben:** `PlayerInput.tactical` (`open`/`close`, nur mit Lebensnummer) wird beim Empfang verarbeitet, vor der Bewegung (`Battlefield.tacticalInput`). Solange das Feld offen ist, setzt der Server Sprint und Abzug jedes Inputs auf false; der Client schickt sie ohnehin nicht, die Vorhersage bleibt deckungsgleich. Das Muster kommt als Nachricht `tactical-pattern` `{ pattern, life }`. Der Pfeil fliegt auf eine neue Betätigung von `fire` im Zustand `armed` nach der Ziehzeit.
- **Je Tick** (`Battlefield.updateTactical`, vor Ausrüstung und Waffe): Feld offen oder Pistole gezogen halten Waffe, Nachladen auf gehaltenen Abzug und Ausrüstung zurück. Nach dem Pfeil feuert ein weiter gehaltener Abzug die Waffe erst nach dem Loslassen (Client gleich).
- **Pfeil:** Bahn in festen Schritten, Segmenttests gegen Gelände, Hindernisse, Gegner (`enemyRayDistance`, dieselben Trefferzonen wie Geschosse) und Nester/Wucherungen (`CombatTargets`). Richtung von der Mündung auf den Punkt unter dem Fadenkreuz. Freier Himmel: senkrechter Strahl über dem Ziel, knapp vor der getroffenen Fläche, gegen Hindernisse (Bögen mit `bottom`); Gelände ist ein Höhenfeld ohne Überhänge.
- **Abrufe** laufen über `SupportSystem` (`Support.ts`): Truppladungen und Funkabstand (`blocker`, `consume`, `refund`), Abrufe mit Gerät, Ziel und optionaler Höhe (`call`), Wirkung bei Ankunft. Der Orbitalschlag fällt über `Grenades.drop` mit `EffectiveGrenade.strike`: Abnahme `strikeFalloff`, Deckung über die Sichtlinie vom Einschlagpunkt (0,6 m darüber, `clearWorldLine`), `structureDamageMultipliers` leer (Nester voller Faktor), Missionsstrukturen mit `structureFactor` 1. Schaden, Beziehung (30 % auf Operator), Rüstung und Ereignisse wie bei Granaten.
- **Rückmeldecodes** (`TACTICAL_FEEDBACK`, über `mission-feedback`): `tactical-wrong`, `-cooldown`, `-no-charge`, `-radio-busy`, `-busy`, `-unavailable`, `-armed`, `-expired`, `-called`, `-miss`, `-no-sky`.
- **Snapshot:** `PlayerState.tactical` (Zustand, Gerät, Bereitschaft, laufende eigene Cooldowns), `PlayersSnapshot.darts` (Abschuss solange er fliegt, Lage, Steckzeit, Gegner-ID, `void`), Kampfereignis `dart` für das Abschussgeräusch. Abrufe stehen wie bisher in `MissionSnapshot.support.calls`.

## Client

- Bindung `TACTICAL_PAD` (STRG links, neu belegbar). `SUPPORT_SUPPLY`/`SUPPORT_BARRAGE` sind entfallen; alte gespeicherte Belegungen werden beim Laden verworfen. Im Vollbild sperrt Keyboard Lock zusätzlich W, T und N (Strg+W/T/N).
- `TacticalController` (`apps/client/src/game`) hält den lokalen Zustand, schickt Befehle und Muster und gleicht nach 0,6 s mit dem eigenen Snapshot ab (verlorene Antwort, Tod, Ablauf). Verlust der Mauserfassung (Esc) schließt das Feld.
- `TacticalPad` (`apps/client/src/ui`): eigene DOM-Ebene mit SVG-Raster, Cursor aus `movementX/Y`, Strecke-gegen-Kreis-Test (`strokeHits`), Geräteliste mit Minimuster und Zustand, Fehlermeldung mit Restzeit. Das Fadenkreuz ist bei offenem Feld ausgeblendet.
- HUD: Zeile „STRG Taktikausrüstung“ unter der Ausrüstung (eigene Geräte, Truppgeräte mit Ladung), Hinweis der gezogenen OBD-7 unter dem Fadenkreuz, Funkfensterzeile mit Abrufen und Einschlagzeit.
- Modell: Feld offen senkt die Waffe, gezogene OBD-7 zeigt die Pistole mit glühender Marke (lokal sofort, für andere aus dem Snapshot).
- Welt (`TacticalView`, `SupportView`): Pfeil im Flug (Bahn aus dem Abschuss), blinkende Leuchtmarke am Ziel, Warnringe 12 m und 3 m, roter Leitstrahl in den Himmel, in der letzten halben Sekunde das herabstürzende Geschoss; beim Einschlag zusätzlich zur Granatenexplosion Lichtsäule, Blitz, Druckring, Feuerkuppel und Rauchpilz sowie eine Erschütterung bis 75 m. Die Effekte zeichnen nach dem Planetenhimmel (`renderOrder` 110), sonst übermalt der transparente Wolkenhimmel sie.
- Klang: Druckluftschuss der OBD-7 mit Piepen der Marke, fernes Rauschen beim Abschuss aus dem Orbit, Heulen im Anflug (bis 260 m), schwerer Einschlag mit Unterdruckschlag, Grollen und nachregnendem Erdreich (`WeaponAudio.orbitalImpact`).

## Tests und Spieltest

- `apps/server/test/tactical-equipment.test.ts`: Katalog und Musterregeln, Schadenskurve und Deckung, Strukturfaktor, Feld (Sprint, Feuer, Ausrüstung gesperrt; falsches Muster; Lebensnummer), voller Orbitalschlag (Pfeil, 3 s, 12 m, Gegner innen/außen, tödlicher Freundbeschuss, Cooldown ab Schuss), Pfeil im Gegner, Fehlschuss und Himmel versperrt (Rückgabe), Abbruch/Ablauf/Tod, Snapshot und Eingabeprüfung.
- `apps/server/test/relay-station.test.ts`: Nachschub und Sperrfeuer über Muster und Pfeil, Ladung verbraucht beim Schuss.
- `apps/client/test/tactical-equipment.test.ts`: Strichtreffer, Geräteliste, Zustandswechsel des Controllers, Abgleich mit dem Snapshot, HUD-Zeilen.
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

## Offene Punkte (Stand 01.12.2026)

Seit 01.12.2026 auf dem Testserver. Weiter geht es erst nach dem Test durch den Nutzer.

**Abnahme der jetzigen Umsetzung**

1. Spieltest mit zwei Clients über das Netz: Leuchtmarke, Leitstrahl und Einschlag beim zweiten Operator, Haltung der OBD-7 beim anderen. Der Server ist mit zwei Operatoren getestet, die Darstellung nur mit einem Client.
2. Hörtest der synthetisierten Klänge: Pfeilschuss, Abschuss im Orbit, Heulen im Anflug, Einschlag.
3. Leistung bei einem Einschlag inmitten einer großen Horde (echte GPU).
4. Nesttreffer im Einschlag: gleicher Pfad wie Granaten (`onBlast`), aber nicht eigens getestet.
5. Nahaufnahme der gezogenen OBD-7 und des fliegenden Pfeils (auf den bisherigen Aufnahmen nicht deutlich).

**Ausbau (vereinbart)**

6. Auswahl von bis zu zwei Geräten in der Rüstkammer, Katalog in die Balance-Registry.
7. Nachschub und Verstärkung (Wiedereinstieg) als Truppgeräte mit Teamcountdown.
8. Eigenes Modell und Haltung der OBD-7 (vorerst die Dienstpistole mit glühender Marke), Unterarmterminal beim Zeichnen.
9. Gamepad-Eingabe für das Feld.

**Werte nach echten Tests**

10. Freundbeschuss (im 12-m-Radius derzeit tödlich, so gewollt), Cooldown, Vorlauf, Reichweite und Flugbahn des Pfeils.
