# Auftragsvorlagen und Zielmechaniken

| Vorlage | Hauptziele | Optionale Ziele |
| --- | --- | --- |
| Nestjagd · `nest-purge` | Das vorhandene Startnest im Westkrater zerstören. | – |
| Relaisverteidigung · `relay-defense` | Alpha oder Bravo aktivieren und die Zone mit mindestens einem lebenden, verbundenen Operator für die Verbindungszeit halten. | Startnest im Westkrater. |
| Relaisverbund · `relay-chain` | Bei einem Relais die Verbindung halten, anschließend das zweite Relais aktivieren. Beide Reihenfolgen sind möglich. | Startnest im Westkrater. |

Seit Generator v2 (8.4B) erzeugen `activate-relay` und `defend-relay` Relaisstationen mit Stufen, Störungen und Funkfenster ([Relaisstation](RELAISSTATION.md)). Die Verteidigungsdauer folgt der Schwierigkeit (45–120 s), „aktivieren“ hat einen kurzen Uplink von 20 s. Generator v3 (29.11.2026, Vorlagen Version 3) ergänzt die Störungen Datensperre und Unterhöhlt und prüft die Fundorte der Tragegegenstände auf Erreichbarkeit. `purge-nest` nutzt eine vom EncounterDirector gebundene Startnest-Instanz. Angreifbare Nester aus späteren Durchbrüchen bleiben taktische Ziele. Die feste Variante verwendet weiter ihre ursprüngliche Nestquote.

Die Verteidigung nutzt die Registry-Einstellung `swarm.missionGeneration.relayDefenseSeconds` (8 s). Der Modifier `early-extraction-pressure` ist mit Nestjagd und Relaisverbund kompatibel. Er multipliziert den bereits anhand der Schwierigkeit aufgelösten Zeitabstand vor der ersten Extraktionsverstärkung mit 0,65. Er setzt das vorhandene Verstärkungssystem und eine verfügbare Einheit des Verstärkungsbudgets voraus. Der Validator weist doppelte und inkompatible Modifier zurück. Nachschub nutzt die vorhandenen Behälter an der Albatross.
