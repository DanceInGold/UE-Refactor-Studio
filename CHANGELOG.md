# Changelog

## 1.4.1

- Fixed: functions that override the engine without the keyword `override` (`virtual void BeginPlay();`, `SetupPlayerInputComponent`, `SetupInputComponent`, `OnPossess`, `NativeConstruct`, …) were treated as the project's own. Randomising renamed them together with their `Super::` call, which no longer compiled – and where there was no `Super::` call the engine silently stopped calling them, so input was never bound. They are now recognised by a `Super::Name()` call and by a list of the virtual functions of common engine classes, and keep their name. A single rename refuses them as well.
- Fixed: a function bound to input by its name – `BindAction(Action, ETriggerEvent::Started, this, TEXT("Jump"))` – kept the old name in the text. It follows now; the name of an input mapping (`BindAction("Jump", …)`, `BindAxis("MoveForward", …)`) is still left alone. Timers set by function name and `AddUFunction` follow too.
- Fixed: renaming something a second time left a chain of core redirects (A→B, B→C). Such chains are not reliably followed when assets load, so Blueprints saved with the first name could lose the function. The older redirect now points straight at the newest name.
- Randomise function names: `AnimNotify_…` functions and console commands (`UFUNCTION(Exec)`) keep their name. The preview lists every function that keeps its name with the reason, and every place that could not be decided for certain.
- Fixed: the preview of the batch tools showed no lines for the first file.

## 1.4.0

- Batch tools, reachable through the new **Tools** button in the header bar. Both run across the whole project or a chosen set of files, show a full before/after preview and are backed up and undoable like any rename.
- **Randomise function names:** every function gets a new, unique random name. Built on the same analysis as a single rename, so declaration, every definition, calls across all files, the `_Implementation` / `_Validate` / `Execute_` variants, qualified calls and reflection name-texts all change together. Reflected `UFUNCTION`s get a `FunctionRedirects` line in `DefaultEngine.ini` so Blueprints keep working. Input-action strings and display texts are left untouched; constructors, destructors, operators and engine overrides are skipped.
- **Remove comments:** deletes every comment while leaving strings and code untouched, with an option to keep documentation comments (`/** */`, `///`).

## 1.3.1

- Update Blueprints: the app checks whether the project has been compiled since the last change. If not, it explains why resaving would fail and offers "Compile, then resave" as one action.
- When compiling or resaving fails, the dialog names the reason and shows the decisive log lines instead of only "failed".
- The editor's log is written to `Saved/UERefactorStudio/Logs/ResavePackages.log` and shown from there. On macOS the dialog previously showed only the output of the editor's trace server.
- Assets the editor did save count as updated even when it ends with an error code.

## 1.3.0

- Rename a module (the folder below `Source`, shown in the editor under "C++ Classes"): the folder, `<Name>.Build.cs` with its rules class, the `<NAME>_API` macro, `IMPLEMENT_…_MODULE`, the module entry in the `.uproject` / `.uplugin`, `*.Target.cs`, dependencies of other modules, include paths and every `/Script/<Name>` path in code and `.ini` files change together. A package redirect keeps Blueprints loading.
- Select a module with the pencil button on its folder in the tree, by clicking its `…_API` macro or through the symbol search.
- Build rules (`*.Build.cs`, `*.Target.cs`) are part of every backup. Restoring moves renamed folders back.
- Fixed: redoing an undone file rename (restoring the automatic "state before restoring" backup) left the old files next to the renamed ones.
- The sample project has a module file, build targets and a game mode setting to try this on.

## 1.2.0

- Rename source files: pick a file in the tree (pencil button), in the header of the code view or by clicking an `#include` line. Partner files with the same base name (`MyActor.h` / `MyActor.cpp`), every `#include` and the `.generated.h` include follow.
- English and German user interface. The language follows the system and can be switched in the header bar.
- Code, comments, tests and documentation are now in English; German lives in `engine/locales/de.json`.
- Releases: every new version on `main` builds the Windows installer, a portable `.exe` and macOS `.dmg` files and publishes them on GitHub.
- CI smoke test starts the real app on Windows and macOS.

## 1.1.0

- Mass-edit values and texts: specifier values such as `Category = "…"`, `DisplayName`, `ClampMin`, unquoted values and ordinary string literals, with per-property selection.
- Update Blueprints through the engine: compile the project and let `UnrealEditor-Cmd -run=ResavePackages` resave the affected assets, then verify and optionally remove the core redirect.

## 1.0.0

- First version: usage search with confidence levels, Blueprint detection through asset name tables, project-wide rename with core redirects, naming rules for C++ and Unreal, backups with restore.
