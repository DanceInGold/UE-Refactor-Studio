# UE Refactor Studio

[English](README.md) | **Deutsch**

Desktop-Werkzeug zum sicheren Umbenennen in Unreal-Engine-C++-Projekten. Du wählst den Ordner mit deinen `.h`- und `.cpp`-Dateien, klickst im Code auf einen Namen und siehst jede Stelle, an der er verwendet wird – mit einer Einschätzung, wie sicher die Zuordnung ist und ob Blueprints betroffen sind. Der neue Name wird danach in allen Dateien eingesetzt. Vor jeder Änderung entsteht ein Backup, das sich per Knopfdruck zurückspielen lässt.

Die App läuft komplett lokal in einem eigenen Fenster. Es wird nichts hochgeladen.

## Download

Installer für jede Version liegen auf der [Releases-Seite](https://github.com/DanceInGold/UE-Refactor-Studio/releases):

| System | Datei |
| --- | --- |
| Windows | `UE-Refactor-Studio-<Version>-win-x64.exe` (Installer) oder `…-portable.exe` (ohne Installation) |
| macOS, Apple Silicon | `UE-Refactor-Studio-<Version>-mac-arm64.dmg` |
| macOS, Intel | `UE-Refactor-Studio-<Version>-mac-x64.dmg` |

Die Apps sind nicht mit einem kostenpflichtigen Entwicklerzertifikat signiert:

- **Windows:** SmartScreen meldet beim ersten Start eine unbekannte App. „Weitere Informationen“ und dann „Trotzdem ausführen“ wählen.
- **macOS:** Beim ersten Start Rechtsklick auf die App und „Öffnen“ wählen. Verweigert macOS das weiterhin, unter Systemeinstellungen → Datenschutz & Sicherheit erlauben.

## Aus dem Quelltext starten

Voraussetzung ist [Node.js](https://nodejs.org) (LTS-Version, 20 oder neuer).

| System | Starten | App selbst bauen |
| --- | --- | --- |
| Windows | Doppelklick auf `Start-Windows.bat` | Doppelklick auf `Build-Windows.bat` |
| macOS | Doppelklick auf `Start-Mac.command` | Doppelklick auf `Build-Mac.command` |

Oder im Terminal: `npm install`, dann `npm start`. Beim ersten Start wird Electron einmalig heruntergeladen (rund 100 MB).

## So arbeitest du damit

1. **Ordner wählen** – am besten den `Source`-Ordner deines Projekts. Liegt er in einem Unreal-Projekt (`.uproject`), findet die App Modulnamen, `Config` und `Content` von selbst. Zum Ausprobieren gibt es auf der Startseite ein Beispielprojekt.
2. **Namen anklicken** – im Code, in der Gliederung links oder über die Symbolsuche (Strg/⌘+P). Das geht für Klassen, Structs, Interfaces, Enums und ihre Werte, Funktionen, Variablen, Delegates, Makros, Namespaces, Parameter und lokale Variablen – und ebenso für Werte, Texte, Dateien und ganze Module (siehe unten).
3. **Fundstellen prüfen** – rechts stehen alle Verwendungen, nach Datei gruppiert. Ein Klick springt zur Stelle. Mit den Häkchen legst du fest, was umbenannt wird.
4. **Neuen Namen eingeben** – die Regeln werden beim Tippen geprüft. „Änderungen prüfen“ zeigt jede betroffene Zeile im Vorher-Nachher-Vergleich. Bis hierhin ist nichts verändert.
5. **Umbenennen** – erst das Backup, dann die Änderung. Danach Projekt neu kompilieren, bei umbenannten Dateien vorher die Projektdateien neu erzeugen.

Die Oberfläche gibt es auf Deutsch und Englisch. Sie folgt der Systemsprache und lässt sich über den Knopf `DE`/`EN` in der Kopfleiste umschalten.

## Was die Stufen bedeuten

| Stufe | Bedeutung | Vorauswahl |
| --- | --- | --- |
| Sicher | Eindeutig dieses Symbol: Deklaration, Definition, `Klasse::Name`, Zugriff innerhalb der Klasse oder über ein Objekt, dessen Typ sich herleiten lässt, Overrides, `Super::`, `_Implementation`, `_Validate`, `Execute_`, `DOREPLIFETIME`, `GET_MEMBER_NAME_CHECKED`, `ReplicatedUsing=` | ausgewählt |
| Vermutlich | Der Typ des Objekts ist nicht herleitbar, der Name im Projekt aber eindeutig. Auch: Namen als Text in Reflection-Aufrufen wie `BindUFunction` oder `FindFunctionByName` und in `EditCondition` | ausgewählt |
| Möglich | Nicht auflösbar und der Name kommt mehrfach vor, oder er steht in einem `#else`-Zweig, einem Makro-Argument oder einem Kommentar | nicht ausgewählt |
| Nicht betroffen | Gleicher Name, aber nachweislich etwas anderes: Mitglied einer anderen Klasse, Parameter, lokale Variable | wird nie geändert |

## Dateien umbenennen

Auch Dateien sind Symbole. Eine Datei-Umbenennung startest du über den Stift neben einer Datei im Baum, den Stift neben dem Dateinamen über dem Code oder mit einem Klick auf eine Zeile `#include "MyActor.h"`.

- Dateien mit demselben Grundnamen (`MyActor.h` und `MyActor.cpp`) werden gemeinsam umbenannt. Eine Datei abwählen, um sie zu lassen, wie sie ist.
- Jedes `#include` der Datei wird angepasst, auch das `MyActor.generated.h`, das das UnrealHeaderTool nach dem Header benennt.
- Geprüft werden unzulässige Zeichen, unter Windows reservierte Namen und vorhandene Dateien gleichen Namens (Unreal verlangt eindeutige Header-Namen).
- Klassen behalten ihren Namen. Um eine Klasse samt Dateien umzubenennen, die Klasse umbenennen und „Dateien mit umbenennen“ angehakt lassen.

Dateinamen stehen in keinem Asset, Blueprints sind also nicht betroffen. Danach die Projektdateien neu erzeugen.

## Modul umbenennen

Der Ordner direkt unter `Source` – der, den der Unreal Editor unter „C++ Classes“ zeigt – ist ein **Modul**. Sein Name ist mehr als ein Ordnername, deshalb wird er als Ganzes umbenannt. Du startest über den Stift am Modulordner im Baum (er trägt das Etikett „Modul“), mit einem Klick auf das Export-Makro `MYGAME_API` in einem beliebigen Header oder über die Symbolsuche.

Was zusammen geändert wird:

| Stelle | Beispiel für `MyGame` → `Arena` |
| --- | --- |
| Modulordner | `Source/MyGame/` → `Source/Arena/` |
| Build-Regeln | `MyGame.Build.cs` → `Arena.Build.cs`, samt Klasse `MyGame : ModuleRules` und Konstruktor |
| Export-Makro | `MYGAME_API` → `ARENA_API` in jedem Header |
| Modul-Makro | `IMPLEMENT_PRIMARY_GAME_MODULE(…, MyGame, …)`, `IMPLEMENT_MODULE(…, MyGame)` |
| Projektdatei | der Eintrag unter `"Modules"` in der `.uproject` / `.uplugin` und `AdditionalDependencies` anderer Module |
| Build-Targets | `ExtraModuleNames.Add("MyGame")` in jeder `*.Target.cs` |
| Andere Module | `"MyGame"` in den Abhängigkeitslisten anderer `*.Build.cs`, auch in Plugins |
| Moduldateien | `MyGame.h` / `MyGame.cpp` und ihre `#include`-Zeilen |
| Pfade | `#include "MyGame/Public/…"`, `TEXT("/Script/MyGame.MyClass")`, `LoadModuleChecked<…>("MyGame")` |
| Config | jedes `/Script/MyGame` in den `.ini`-Dateien unter `Config`: Abschnittsnamen, Klassenpfade, die neue Seite bestehender Redirects |

Jede Stelle wird aufgelistet und lässt sich abwählen – bis auf die wenigen, die nur gemeinsam funktionieren (die `Build.cs`, ihre Rules-Klasse und der Moduleintrag der Projektdatei). Ein Text, der nur zufällig dem Modulnamen gleicht, steht unter „Möglich“ und bleibt unberührt, solange du ihn nicht anhakst.

- **Blueprints:** Assets speichern das Modul als `/Script/MyGame`. Die App zeigt, wie viele Assets diesen Pfad enthalten, und trägt eine Zeile in die `DefaultEngine.ini` ein (bei einem Plugin-Modul in die `.ini` des Plugins), die alle Klassen, Structs und Enums des Moduls abdeckt: `+PackageRedirects=(OldName="/Script/MyGame",NewName="/Script/Arena")`. Über den Knopf **Blueprints** kann Unreal den neuen Pfad danach fest in diese Assets schreiben.
- **Bleibt unverändert:** der Dateiname der `.uproject`, die Build-Targets (`MyGame.Target.cs`, `MyGameEditor.Target.cs` und ihre Klassen) und Namen, die den Modulnamen nur enthalten, etwa `FMyGameModule` oder `LogMyGame`. Die benennst du danach wie jedes andere Symbol oder jede andere Datei um.
- **Regeln:** nur Buchstaben, Ziffern und Unterstriche, nicht der Name eines anderen Moduls im Projekt oder eines Engine-Moduls, und kein vorhandener Ordner dieses Namens.
- **Den Ordner über dem Modul öffnen** – `Source` oder den Projektordner. Ist der geöffnete Ordner der Modulordner selbst, weist die App darauf hin und bietet an, den darüberliegenden zu öffnen.
- **Danach:** Editor und IDE schließen, `Binaries` und `Intermediate` löschen, Projektdateien neu erzeugen und kompilieren.
- Windows kann einen Ordner nicht umbenennen, solange ein anderes Programm eine Datei daraus geöffnet hat. Die App bricht dann ab, bevor sie etwas geändert hat.

## Werte und Texte in Masse ändern

Auch alles, was ein Wert ist, lässt sich anklicken: der Text hinter `Category =`, `DisplayName =`, `ToolTip =`, Zahlen wie `ClampMin = 0`, Werte ohne Anführungszeichen (`Category=Item`) und gewöhnliche Texte im Code (`TEXT("…")`). Die Schlüssel selbst – `Category`, `meta`, `EditAnywhere` – gibt Unreal vor; sie bleiben, wie sie sind.

Beispiel: Eigenschaften in eine andere Kategorie verschieben. Ein Klick auf `"Health"` in irgendeinem `Category = "Health"` listet jede Eigenschaft und Funktion mit dieser Kategorie, in allen Dateien. Jede Zeile nennt, wozu sie gehört (`UHealthComponent::MaxHealth`). Was nicht mit umziehen soll, abwählen, neuen Wert eingeben, fertig.

| Stufe | Bei Werten in U-Makros | Bei Texten im Code |
| --- | --- | --- |
| Sicher | gleicher Schlüssel, gleicher Wert | gleicher Text im gleichen Aufruf, etwa beide in `BindAction(…)` |
| Vermutlich | Unterkategorie (`Health|Regen`): ersetzt wird nur der vordere Teil | – |
| Möglich | andere Groß-/Kleinschreibung, oder derselbe Text unter einem anderen Schlüssel oder im Code | derselbe Text in einem anderen Aufruf oder in einem U-Makro |

Enthält der neue Wert Leer- oder Sonderzeichen, bekommen Stellen ohne Anführungszeichen automatisch welche. Für Werte ist kein Core Redirect nötig: Kategorien und Anzeigenamen sind reine Editor-Anzeige.

## Stapel-Werkzeuge

Die Schaltfläche **Werkzeuge** in der Kopfzeile wendet eine Änderung auf einmal über viele Dateien an. Zuerst wird der ganze Quellordner gesichert, und das Ergebnis lässt sich wie jede Umbenennung rückgängig machen.

- **Funktionsnamen zufällig ersetzen** gibt jeder Funktion im Projekt einen neuen Zufallsnamen. Es baut auf derselben Analyse auf wie eine einzelne Umbenennung und hält das Projekt damit konsistent: die Deklaration, jede Definition, jeder Aufruf über alle Dateien, die Varianten `_Implementation` / `_Validate` / `Execute_`, qualifizierte Aufrufe (`Super::`, `MyClass::`) und Name-als-Text-Referenzen der Reflection ziehen gemeinsam mit. Jeder neue Name ist eindeutig und besteht die C++- und Unreal-Namensregeln. Für reflektierte Funktionen (`UFUNCTION`) wird eine Zeile `+FunctionRedirects=…` in `DefaultEngine.ini` ergänzt, damit vorhandene Blueprints weiterhin die richtige Funktion aufrufen; danach kann die Schaltfläche **Blueprints** die neuen Namen dauerhaft in die Assets schreiben. Input-Action-Texte wie `BindAxis("MoveForward", …)` und Anzeigetexte bleiben unangetastet – nur die C++-Funktion und ihre Referenzen ändern sich. Funktionen, deren Name von außen vorgegeben ist, behalten ihn, und die Vorschau listet sie mit Begründung auf: Überschreibungen von Engine-Funktionen wie `BeginPlay`, `SetupPlayerInputComponent` oder `NativeConstruct` (erkannt mit und ohne das Schlüsselwort `override`), `AnimNotify_…`-Funktionen und Konsolenbefehle (`UFUNCTION(Exec)`). Konstruktoren, Destruktoren und Operatoren werden ebenfalls ausgelassen. Eine über ihren Namen gebundene Funktion – `BindAction(Action, ETriggerEvent::Started, this, TEXT("Jump"))`, `BindUFunction`, Timer per Funktionsname – wird auch im Text umbenannt.
- **Kommentare entfernen** löscht jeden Kommentar aus den Quelldateien. Texte und Code werden nie angefasst, ein Zeilenkommentar nimmt seine eigene Leerzeile mit, und *Dokumentationskommentare behalten* lässt `/** … */` und `///` stehen.

Beide Werkzeuge arbeiten auf dem ganzen Projekt oder auf einer Auswahl von Dateien, zeigen eine vollständige Vorher/Nachher-Vorschau und melden genau, was sie geändert haben.

## Blueprints

Die App beantwortet zwei Fragen getrennt:

- **Kann ein Blueprint das Symbol verwenden?** Das steht sicher im C++-Code: `UPROPERTY`, `UFUNCTION`, `UCLASS`, `USTRUCT`, `UENUM` mit ihren Angaben wie `BlueprintCallable`, `BlueprintReadWrite`, `EditAnywhere`, `BlueprintImplementableEvent`, `BindWidget`, `SaveGame` oder `Config`. Zu jeder Angabe steht dabei, was sie beim Umbenennen bedeutet.
- **Wird es tatsächlich verwendet?** Dafür liest die App die Namenstabellen aller `.uasset`- und `.umap`-Dateien im `Content`-Ordner. Dort speichert Unreal jeden Namen, den ein Asset verwendet. Stehen Name, Klasse und Modul gemeinsam in einem Asset, gilt die Nutzung als sehr sicher. Fehlt der Klassenbezug, als vermutlich oder möglich.

Auf Wunsch trägt die App einen **Core Redirect** in `Config/DefaultEngine.ini` ein (`ClassRedirects`, `StructRedirects`, `EnumRedirects` mit `ValueChanges`, `PropertyRedirects`, `FunctionRedirects`). Damit findet der Editor das Symbol sofort unter dem neuen Namen – die Blueprints funktionieren weiter, ohne dass du sie anfasst.

### Neue Namen fest in die Blueprints schreiben

`.uasset`-Dateien sind ein versionsabhängiges Binärformat. Sie von außen zu patchen wäre ein Glücksspiel mit deinem Content, deshalb schreibt die App nie selbst in ein Asset. Stattdessen lässt sie das die Engine tun. Der Knopf **Blueprints** in der Kopfleiste führt zwei Schritte aus und zeigt dabei die Ausgabe an:

1. **Projekt kompilieren** – ruft das Build-Skript der Engine für das Editor-Target auf. Wer lieber in der IDE baut, überspringt den Schritt.
2. **Assets neu speichern** – startet `UnrealEditor-Cmd` mit `-run=ResavePackages` nur für die Assets, in denen der alte Name steht. Unreal lädt sie, wendet den Redirect an und speichert sie.

Schritt 2 ergibt nur mit dem kompilierten Stand des umbenannten Codes Sinn. Die App vergleicht deshalb die Bibliotheken des Projekts in `Binaries` mit dem Quelltext: Wurde das Projekt seit der letzten Änderung nicht kompiliert, sagt sie das und bietet **Kompilieren, dann Assets neu speichern** als eine Aktion an. Sonst würde sich der Editor entweder sofort beenden oder mit dem Code von vor der Umbenennung laufen, in dem es die neuen Namen noch nicht gibt.

Schlägt ein Schritt fehl, nennt der Dialog den Grund in klaren Worten – Projekt nicht kompiliert, Compilerfehler, ein Blueprint, das eine Funktion nicht mehr findet, ein schreibgeschütztes Asset, ein Absturz – und zeigt die entscheidenden Log-Zeilen. Das vollständige Log des Editors zu diesem Lauf liegt in `<Projekt>/Saved/UERefactorStudio/Logs/ResavePackages.log`.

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

Vor jeder Umbenennung sichert die App alle Quelldateien des Ordners, die Build-Regeln (`*.Build.cs`, `*.Target.cs`) und jede weitere Datei, die sie gleich ändert (`.ini`, `.uproject`). Die Backups liegen in `<Projekt>/Saved/UERefactorStudio/Backups`, also außerhalb von `Source`, damit Unreal die Kopien nicht mitkompiliert. Ohne `.uproject` liegen sie im Benutzerordner der App; der Pfad steht unten in der Statuszeile.

- **Rückgängig** in der Kopfleiste nimmt die letzte Umbenennung zurück.
- **Backups** zeigt alle Stände zum Wiederherstellen oder Löschen. „Jetzt sichern“ legt von Hand einen an.
- Vor jedem Wiederherstellen wird der aktuelle Stand selbst gesichert. Auch das Zurückspielen lässt sich also zurücknehmen.
- Schlägt eine Umbenennung mittendrin fehl, wird der gesicherte Stand sofort zurückgespielt.
- Umbenannte Dateien und Ordner gehören dazu: Wer eine Modul-Umbenennung zurücknimmt, bekommt den Ordner zurück, und wer sie wiederholt, bekommt ihn wieder unter dem neuen Namen.

## Grenzen

Die App analysiert den Code selbst, ohne Compiler und ohne Engine-Header. Das macht sie schnell (3000 Dateien in unter einer Sekunde) und unabhängig von Build-Einstellungen, hat aber Grenzen:

- Objekttypen werden aus Deklarationen, `Cast<T>`, `auto`, Schleifen und Unreal-Containern hergeleitet. Wo das nicht gelingt, etwa bei Rückgabewerten von Engine-Funktionen oder eigenem `operator[]`, erscheint die Stelle als „Vermutlich“ oder „Möglich“ statt als „Sicher“.
- Namen, die erst ein Makro zusammensetzt (`##`), werden nicht gefunden. Argumente unbekannter Makros gelten als „Möglich“.
- In `#if … #else`-Blöcken wird der erste Zweig strukturell ausgewertet. Fundstellen im `#else`-Zweig gelten als „Möglich“.
- Die Blueprint-Erkennung ist eine Prüfung auf Namen, kein Auswerten der Graphen. Ein Treffer ohne Klassenbezug kann etwas Gleichnamiges sein.
- Texte im Code haben keine Bedeutung, die sich prüfen ließe. Ob `TEXT("Muzzle")` ein Socket-Name ist, den auch ein Asset kennt, weiß die App nicht – sie weist bei Aufrufen wie `BindAction(…)` darauf hin.
- Schreibgeschützte Dateien (zum Beispiel unter Perforce nicht ausgecheckt) werden erkannt und nicht angefasst – vorher auschecken.
- Der Compiler bleibt die letzte Instanz: Nach dem Umbenennen einmal bauen. Meldet er eine vergessene Stelle, hilft „Rückgängig“ oder ein zweiter Durchlauf mit dieser Stelle ausgewählt.

## Entwicklung

```
npm test        # 29 End-to-End-Tests der Engine, ohne Abhängigkeiten
npm start       # App starten (braucht npm install)
npm run smoke   # App starten, Beispielprojekt öffnen, Symbol auswählen, beenden
```

Die Tests arbeiten auf einer Kopie des Beispielprojekts und decken Auflösung, das Umbenennen von Symbolen, Dateien, Modulen und Werten, Core Redirects, Backup und Wiederherstellen, Kodierungen, Blueprint-Erkennung, das Aktualisieren der Assets (mit Stellvertreter-Editor), beide Sprachen und schwierige Unreal-Konstrukte ab. Die Assets im Beispielprojekt sind Platzhalter mit einer Namenstabelle im Unreal-Format; sie lassen sich nicht im Editor öffnen.

Code, Kommentare und Tests sind auf Englisch geschrieben.

```
main.js, preload.js   Fenster und Brücke zur Oberfläche (Electron)
engine/               Lexer, Parser, Projekt-Index, Verwendungssuche, Werte, Dateien, Module, Regeln, Blueprint-Erkennung,
                      Engine-Anbindung, Umbenennen, Backups – reines Node.js ohne Abhängigkeiten
engine/locales/       Übersetzungen (Englisch ist die Ausgangssprache)
renderer/             Oberfläche (HTML, CSS, JavaScript ohne Framework)
sample/DemoProject/   Beispielprojekt
test/                 Tests
```

### Releases

Pro Version gibt es ein Release. Für ein neues: `version` in `package.json` erhöhen, in `CHANGELOG.md` einen Abschnitt `## X.Y.Z` ergänzen und nach `main` pushen. GitHub Actions baut dann den Windows-Installer, die portable `.exe` und die macOS-`.dmg`-Dateien und veröffentlicht sie als Release `vX.Y.Z`, mit dem Changelog-Abschnitt als Release-Notizen. Ein von Hand gepushter Tag `vX.Y.Z` funktioniert ebenfalls. Jeder Push führt außerdem die Tests und einen Smoke-Test der echten App unter Windows und macOS aus.

### Übersetzungen

Die englischen Texte im Quelltext sind die Schlüssel. Für eine weitere Sprache `engine/locales/de.json` kopieren, die Werte übersetzen und die Datei in `engine/i18n.js` eintragen.

## Lizenz

MIT
