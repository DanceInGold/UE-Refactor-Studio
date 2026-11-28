# UE Refactor Studio

Desktop-Werkzeug zum sicheren Umbenennen in Unreal-Engine-C++-Projekten. Du wählst den Ordner mit deinen `.h`- und `.cpp`-Dateien, klickst im Code auf einen Namen und siehst jede Stelle, an der er verwendet wird – mit einer Einschätzung, wie sicher die Zuordnung ist und ob Blueprints betroffen sind. Der neue Name wird danach in allen Dateien eingesetzt. Vor jeder Änderung entsteht ein Backup, das sich per Knopfdruck zurückspielen lässt.

Die App läuft komplett lokal in einem eigenen Fenster. Es wird nichts hochgeladen.

## Starten

Voraussetzung ist [Node.js](https://nodejs.org) (LTS-Version, 20 oder neuer).

| System | Starten | Als eigenständige App bauen |
| --- | --- | --- |
| Windows | Doppelklick auf `Start-Windows.bat` | Doppelklick auf `Build-Windows.bat`, Ergebnis: Installer und portable `.exe` in `dist` |
| macOS | Doppelklick auf `Start-Mac.command` | Doppelklick auf `Build-Mac.command`, Ergebnis: `.dmg` für Apple Silicon und Intel in `dist` |

Beim ersten Start lädt `npm install` einmalig Electron herunter (rund 100 MB, Internet nötig). Danach startet die App ohne Netz.

Hinweise zu den selbst gebauten Apps: Sie sind nicht mit einem Entwicklerzertifikat signiert.

- **Windows:** SmartScreen meldet beim ersten Start eine unbekannte App. „Weitere Informationen“ und dann „Trotzdem ausführen“ wählen.
- **macOS:** Beim ersten Start Rechtsklick auf die App und „Öffnen“ wählen. Dasselbe gilt für die `.command`-Dateien, wenn macOS sie nach dem Entpacken blockiert. Alternativ im Terminal: `cd` in diesen Ordner, dann `npm install && npm start`.
- Die Mac-Version lässt sich nur auf einem Mac bauen, die Windows-Version auf Windows. Liegt das Projekt auf GitHub, baut der Workflow unter `.github/workflows/build.yml` beide automatisch.

## So arbeitest du damit

1. **Ordner wählen** – am besten den `Source`-Ordner deines Projekts. Liegt er in einem Unreal-Projekt (`.uproject`), findet die App Modulnamen, `Config` und `Content` von selbst. Zum Ausprobieren gibt es auf der Startseite ein Beispielprojekt.
2. **Namen anklicken** – im Code, in der Gliederung links oder über die Symbolsuche (Strg/⌘+P). Das geht für Klassen, Structs, Interfaces, Enums und ihre Werte, Funktionen, Variablen, Delegates, Makros, Namespaces, Parameter und lokale Variablen – und ebenso für Werte und Texte (siehe unten).
3. **Fundstellen prüfen** – rechts stehen alle Verwendungen, nach Datei gruppiert. Ein Klick springt zur Stelle. Mit den Häkchen legst du fest, was umbenannt wird.
4. **Neuen Namen eingeben** – die Regeln werden beim Tippen geprüft. „Änderungen prüfen“ zeigt jede betroffene Zeile im Vorher-Nachher-Vergleich. Bis hierhin ist nichts verändert.
5. **Umbenennen** – erst das Backup, dann die Änderung. Danach Projekt neu kompilieren, bei umbenannten Dateien vorher die Projektdateien neu erzeugen.

## Was die Stufen bedeuten

| Stufe | Bedeutung | Vorauswahl |
| --- | --- | --- |
| Sicher | Eindeutig dieses Symbol: Deklaration, Definition, `Klasse::Name`, Zugriff innerhalb der Klasse oder über ein Objekt, dessen Typ sich herleiten lässt, Overrides, `Super::`, `_Implementation`, `_Validate`, `Execute_`, `DOREPLIFETIME`, `GET_MEMBER_NAME_CHECKED`, `ReplicatedUsing=` | ausgewählt |
| Vermutlich | Der Typ des Objekts ist nicht herleitbar, der Name im Projekt aber eindeutig. Auch: Namen als Text in Reflection-Aufrufen wie `BindUFunction` oder `FindFunctionByName` und in `EditCondition` | ausgewählt |
| Möglich | Nicht auflösbar und der Name kommt mehrfach vor, oder er steht in einem `#else`-Zweig, einem Makro-Argument oder einem Kommentar | nicht ausgewählt |
| Nicht betroffen | Gleicher Name, aber nachweislich etwas anderes: Mitglied einer anderen Klasse, Parameter, lokale Variable | wird nie geändert |

## Werte und Texte in Masse ändern

Auch alles, was ein Wert ist, lässt sich anklicken: der Text hinter `Category =`, `DisplayName =`, `ToolTip =`, Zahlen wie `ClampMin = 0`, Werte ohne Anführungszeichen (`Category=Item`) und gewöhnliche Texte im Code (`TEXT("…")`). Die Schlüssel selbst – `Category`, `meta`, `EditAnywhere` – gibt Unreal vor; sie bleiben, wie sie sind.

Beispiel: Eigenschaften in eine andere Kategorie verschieben. Ein Klick auf `"Health"` in irgendeinem `Category = "Health"` listet jede Eigenschaft und Funktion mit dieser Kategorie, in allen Dateien. Jede Zeile nennt, wozu sie gehört (`UHealthComponent::MaxHealth`). Was nicht mit umziehen soll, abwählen, neuen Wert eingeben, fertig.

| Stufe | Bei Werten in U-Makros | Bei Texten im Code |
| --- | --- | --- |
| Sicher | gleicher Schlüssel, gleicher Wert | gleicher Text im gleichen Aufruf, etwa beide in `BindAction(…)` |
| Vermutlich | Unterkategorie (`Health|Regen`): ersetzt wird nur der vordere Teil | – |
| Möglich | andere Groß-/Kleinschreibung, oder derselbe Text unter einem anderen Schlüssel oder im Code | derselbe Text in einem anderen Aufruf oder in einem U-Makro |

Enthält der neue Wert Leer- oder Sonderzeichen, bekommen Stellen ohne Anführungszeichen automatisch welche. Für Werte ist kein Core Redirect nötig: Kategorien und Anzeigenamen sind reine Editor-Anzeige.

## Blueprints

Die App beantwortet zwei Fragen getrennt:

- **Kann ein Blueprint das Symbol verwenden?** Das steht sicher im C++-Code: `UPROPERTY`, `UFUNCTION`, `UCLASS`, `USTRUCT`, `UENUM` mit ihren Angaben wie `BlueprintCallable`, `BlueprintReadWrite`, `EditAnywhere`, `BlueprintImplementableEvent`, `BindWidget`, `SaveGame` oder `Config`. Zu jeder Angabe steht dabei, was sie beim Umbenennen bedeutet.
- **Wird es tatsächlich verwendet?** Dafür liest die App die Namenstabellen aller `.uasset`- und `.umap`-Dateien im `Content`-Ordner. Dort speichert Unreal jeden Namen, den ein Asset verwendet. Stehen Name, Klasse und Modul gemeinsam in einem Asset, gilt die Nutzung als sehr sicher. Fehlt der Klassenbezug, als vermutlich oder möglich.

Auf Wunsch trägt die App einen **Core Redirect** in `Config/DefaultEngine.ini` ein (`ClassRedirects`, `StructRedirects`, `EnumRedirects` mit `ValueChanges`, `PropertyRedirects`, `FunctionRedirects`). Damit findet der Editor das Symbol sofort unter dem neuen Namen – die Blueprints funktionieren weiter, ohne dass du sie anfasst.

### Neue Namen fest in die Blueprints schreiben

`.uasset`-Dateien sind ein versionsabhängiges Binärformat. Sie von außen zu patchen wäre ein Glücksspiel mit deinem Content, deshalb schreibt die App nie selbst in ein Asset. Stattdessen lässt sie das die Engine tun. Der Knopf **Blueprints** in der Kopfleiste führt zwei Schritte aus und zeigt dabei die Ausgabe an:

1. **Projekt kompilieren** – ruft das Build-Skript der Engine für das Editor-Target auf. Wer lieber in der IDE baut, überspringt den Schritt.
2. **Assets neu speichern** – startet `UnrealEditor-Cmd` mit `-run=ResavePackages` nur für die Assets, in denen der alte Name steht. Unreal lädt sie, wendet den Redirect an und speichert sie.

Danach liest die App die Namenstabellen erneut und zeigt je Asset, ob der alte Name verschwunden ist. Erst dann bietet sie an, den Redirect wieder zu entfernen. Bleibt der alte Name in einem Asset stehen, den Redirect einfach stehen lassen – er kostet nichts.

- Die Engine wird über die `.uproject` gefunden (Epic Games Launcher, Registry bei Quelltext-Builds). Klappt das nicht, wählst du den Engine-Ordner einmal von Hand.
- Der Unreal Editor muss dabei geschlossen sein.
- Vor dem Speichern werden die betroffenen Assets gesichert. Nimmst du die Umbenennung später zurück, gehen auch sie auf den alten Stand.
- Dieser Teil wurde mit einem Stellvertreter für den Editor getestet, nicht gegen eine echte Engine-Installation. Beide Befehle stehen im Dialog zum Nachlesen und Kopieren.

Zwei Fälle brauchen Handarbeit im Editor und werden deshalb ausdrücklich angezeigt: `BindWidget`-Variablen (das Widget im Widget-Blueprint muss gleich heißen) und umbenannte Parameter von Blueprint-Funktionen (Pin-Namen).

## Berücksichtigte Regeln

- **C++:** gültige Bezeichner, reservierte Schlüsselwörter, Namenskollisionen in der Klasse samt Basis- und abgeleiteten Klassen, Verdeckung durch Parameter und lokale Variablen, Überladungen (werden gemeinsam umbenannt), virtuelle Funktionen mit allen Overrides.
- **Unreal:** Pflicht-Präfixe für reflektierte Typen (`A`, `U`, `F`), Interface-Paare `U…`/`I…`, `E` für Enums, `b` für bool, PascalCase, Groß-/Kleinschreibung bei reflektierten Namen, automatisch vergebene Namen (`_Implementation`, `_Validate`, `Execute_`).
- **Gesperrt** sind Funktionen, die eine Engine-Funktion überschreiben (`BeginPlay`, `Tick` …), und alles, was im gewählten Ordner nicht deklariert ist.
- **Klassen:** Auf Wunsch werden `MyActor.h` und `MyActor.cpp` mit umbenannt und alle `#include`-Zeilen samt `MyActor.generated.h` angepasst.
- Kodierung, BOM und Zeilenenden jeder Datei bleiben erhalten.

## Backups

Vor jeder Umbenennung sichert die App alle Quelldateien des Ordners und die betroffene `.ini`. Die Backups liegen in `<Projekt>/Saved/UERefactorStudio/Backups`, also außerhalb von `Source`, damit Unreal die Kopien nicht mitkompiliert. Ohne `.uproject` liegen sie im Benutzerordner der App; der Pfad steht unten in der Statuszeile.

- **Rückgängig** in der Kopfleiste nimmt die letzte Umbenennung zurück.
- **Backups** zeigt alle Stände zum Wiederherstellen oder Löschen. „Jetzt sichern“ legt von Hand einen an.
- Vor jedem Wiederherstellen wird der aktuelle Stand selbst gesichert. Auch das Zurückspielen lässt sich also zurücknehmen.
- Schlägt eine Umbenennung mittendrin fehl, wird der gesicherte Stand sofort zurückgespielt.

## Grenzen

Die App analysiert den Code selbst, ohne Compiler und ohne Engine-Header. Das macht sie schnell (3000 Dateien in unter einer Sekunde) und unabhängig von Build-Einstellungen, hat aber Grenzen:

- Objekttypen werden aus Deklarationen, `Cast<T>`, `auto`, Schleifen und Unreal-Containern hergeleitet. Wo das nicht gelingt, etwa bei Rückgabewerten von Engine-Funktionen oder eigenem `operator[]`, erscheint die Stelle als „Vermutlich“ oder „Möglich“ statt als „Sicher“.
- Namen, die erst ein Makro zusammensetzt (`##`), werden nicht gefunden. Argumente unbekannter Makros gelten als „Möglich“.
- In `#if … #else`-Blöcken wird der erste Zweig strukturell ausgewertet. Fundstellen im `#else`-Zweig gelten als „Möglich“.
- Die Blueprint-Erkennung ist eine Prüfung auf Namen, kein Auswerten der Graphen. Ein Treffer ohne Klassenbezug kann etwas Gleichnamiges sein.
- Texte im Code haben keine Bedeutung, die sich prüfen ließe. Ob `TEXT("Muzzle")` ein Socket-Name ist, den auch ein Asset kennt, weiß die App nicht – sie weist bei Aufrufen wie `BindAction(…)` darauf hin.
- Schreibgeschützte Dateien (zum Beispiel unter Perforce nicht ausgecheckt) werden erkannt und nicht angefasst – vorher auschecken.
- Der Compiler bleibt die letzte Instanz: Nach dem Umbenennen einmal bauen. Meldet er eine vergessene Stelle, hilft „Rückgängig“ oder ein zweiter Durchlauf mit dieser Stelle ausgewählt.

## Tests

```
npm test
```

führt 23 End-to-End-Tests der Engine an einer Kopie des Beispielprojekts aus: Auflösung, Umbenennen, Werte und Texte, Core Redirects, Backup und Wiederherstellen, Kodierungen, Blueprint-Erkennung, das Aktualisieren der Assets (mit Stellvertreter-Editor) und schwierige Unreal-Konstrukte.

Die Assets im Beispielprojekt sind Platzhalter mit einer Namenstabelle im Unreal-Format. Sie lassen sich nicht im Editor öffnen.

## Aufbau

```
main.js, preload.js   Fenster und Brücke zur Oberfläche (Electron)
engine/               Lexer, Parser, Projekt-Index, Verwendungssuche, Werte, Regeln, Blueprint-Erkennung,
                      Engine-Anbindung, Umbenennen, Backups – reines Node.js ohne Abhängigkeiten
renderer/             Oberfläche (HTML, CSS, JavaScript ohne Framework)
sample/DemoProject/   Beispielprojekt
test/                 Tests
```
