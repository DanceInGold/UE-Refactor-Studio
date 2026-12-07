# UE Refactor Studio

**English** | [Deutsch](README.de.md)

Desktop tool for safe renaming in Unreal Engine C++ projects. Choose the folder with your `.h` and `.cpp` files, click a name in the code and see every place it is used – with an estimate of how certain the match is and whether Blueprints are affected. The new name is then applied across all files. Every change is preceded by a backup that can be restored with one click.

The app runs entirely on your machine in its own window. Nothing is uploaded.

## Download

Installers for every version are on the [Releases page](https://github.com/DanceInGold/UE-Refactor-Studio/releases):

| System | File |
| --- | --- |
| Windows | `UE-Refactor-Studio-<version>-win-x64.exe` (installer) or `…-portable.exe` (no installation) |
| macOS, Apple Silicon | `UE-Refactor-Studio-<version>-mac-arm64.dmg` |
| macOS, Intel | `UE-Refactor-Studio-<version>-mac-x64.dmg` |

The apps are not signed with a paid developer certificate:

- **Windows:** SmartScreen warns about an unknown app on first start. Choose "More info", then "Run anyway".
- **macOS:** On first start, right-click the app and choose "Open". If macOS still refuses, allow it under System Settings → Privacy & Security.

## Run from source

Requires [Node.js](https://nodejs.org) (LTS, version 20 or newer).

| System | Start | Build the app yourself |
| --- | --- | --- |
| Windows | double-click `Start-Windows.bat` | double-click `Build-Windows.bat` |
| macOS | double-click `Start-Mac.command` | double-click `Build-Mac.command` |

Or in a terminal: `npm install`, then `npm start`. The first start downloads Electron once (about 100 MB).

## How to use it

1. **Choose a folder** – ideally the `Source` folder of your project. If it sits inside an Unreal project (`.uproject`), the app finds module names, `Config` and `Content` by itself. The welcome page offers a sample project for trying things out.
2. **Click a name** – in the code, in the outline on the left or through the symbol search (Ctrl/⌘+P). This works for classes, structs, interfaces, enums and their values, functions, variables, delegates, macros, namespaces, parameters and local variables – and also for values, texts, files and whole modules (see below).
3. **Review the occurrences** – all usages are listed on the right, grouped by file. A click jumps to the place. The checkboxes decide what gets renamed.
4. **Enter the new name** – the rules are checked while you type. "Review changes" shows every affected line as before/after. Nothing has been changed up to this point.
5. **Rename** – first the backup, then the change. Afterwards recompile the project; if files were renamed, regenerate the project files first.

The interface is available in English and German. It follows the system language and can be switched with the `EN`/`DE` button in the header bar.

## What the levels mean

| Level | Meaning | Preselected |
| --- | --- | --- |
| Certain | Clearly this symbol: declaration, definition, `Class::Name`, access inside the class or through an object whose type can be derived, overrides, `Super::`, `_Implementation`, `_Validate`, `Execute_`, `DOREPLIFETIME`, `GET_MEMBER_NAME_CHECKED`, `ReplicatedUsing=` | yes |
| Likely | The object's type cannot be derived, but the name is unique in the project. Also: names as text in reflection calls such as `BindUFunction` or `FindFunctionByName`, and in `EditCondition` | yes |
| Possible | Cannot be resolved and the name occurs more than once, or it sits in an `#else` branch, a macro argument or a comment | no |
| Not affected | Same name, but provably something else: member of another class, parameter, local variable | never changed |

## Renaming files

Files are symbols too. Start a file rename with the pencil button next to a file in the tree, the pencil next to the file name above the code, or by clicking an `#include "MyActor.h"` line.

- Files with the same base name (`MyActor.h` and `MyActor.cpp`) are renamed together. Untick a file to leave it as it is.
- Every `#include` of the file is adjusted, including the `MyActor.generated.h` include that UnrealHeaderTool names after the header.
- The app checks for invalid characters, names reserved by Windows and existing files with the same name (Unreal requires unique header names).
- Classes keep their names. To rename a class together with its files, rename the class and leave "Rename the files too" ticked.

File names are not stored in assets, so Blueprints are unaffected. Regenerate the project files afterwards.

## Renaming a module

The folder directly below `Source` – the one the Unreal Editor shows under "C++ Classes" – is a **module**. Its name is not just a folder name, so it is renamed as one unit. Start with the pencil button on the module folder in the tree (it carries a "Module" tag), by clicking the export macro `MYGAME_API` in any header, or through the symbol search.

What changes together:

| Place | Example for `MyGame` → `Arena` |
| --- | --- |
| Module folder | `Source/MyGame/` → `Source/Arena/` |
| Build rules | `MyGame.Build.cs` → `Arena.Build.cs`, including the class `MyGame : ModuleRules` and its constructor |
| Export macro | `MYGAME_API` → `ARENA_API` in every header |
| Module macro | `IMPLEMENT_PRIMARY_GAME_MODULE(…, MyGame, …)`, `IMPLEMENT_MODULE(…, MyGame)` |
| Project file | the entry in `"Modules"` of the `.uproject` / `.uplugin`, and `AdditionalDependencies` of other modules |
| Build targets | `ExtraModuleNames.Add("MyGame")` in every `*.Target.cs` |
| Other modules | `"MyGame"` in the dependency lists of other `*.Build.cs` files, including plugins |
| Module files | `MyGame.h` / `MyGame.cpp` and their `#include` lines |
| Paths | `#include "MyGame/Public/…"`, `TEXT("/Script/MyGame.MyClass")`, `LoadModuleChecked<…>("MyGame")` |
| Config | every `/Script/MyGame` in the `.ini` files below `Config`: section names, class paths, the new side of existing redirects |

Every place is listed and can be unticked, except the few that only work together (the `Build.cs`, its rules class and the module entry of the project file). A text that merely equals the module name is listed under "Possible" and left alone unless you tick it.

- **Blueprints:** assets store the module as `/Script/MyGame`. The app shows how many assets contain this path and adds one line to `DefaultEngine.ini` (for a plugin module: to the plugin's own `.ini`) that covers every class, struct and enum of the module: `+PackageRedirects=(OldName="/Script/MyGame",NewName="/Script/Arena")`. The **Blueprints** button can then let Unreal write the new path into these assets.
- **Kept as they are:** the `.uproject` file name, the build targets (`MyGame.Target.cs`, `MyGameEditor.Target.cs` and their classes) and names that merely contain the module name, such as `FMyGameModule` or `LogMyGame`. Rename those afterwards like any other symbol or file.
- **Rules:** letters, digits and underscores only, not the name of another module of the project or of an engine module, and no existing folder of that name.
- **Open the folder above the module** – `Source` or the project folder. If the opened folder is the module folder itself, the app says so and offers to open the one above.
- **Afterwards:** close the editor and your IDE, delete `Binaries` and `Intermediate`, regenerate the project files and compile.
- Windows cannot rename a folder while another program has a file in it open. In that case the app stops before it has changed anything.

## Changing values and texts in bulk

Anything that is a value can be clicked as well: the text after `Category =`, `DisplayName =`, `ToolTip =`, numbers such as `ClampMin = 0`, unquoted values (`Category=Item`) and ordinary texts in code (`TEXT("…")`). The keys themselves – `Category`, `meta`, `EditAnywhere` – are defined by Unreal and stay as they are.

Example: moving properties into another category. Clicking `"Health"` in any `Category = "Health"` lists every property and function with this category, across all files. Each row names what it belongs to (`UHealthComponent::MaxHealth`). Untick what should stay, enter the new value, done.

| Level | Values in U-macros | Texts in code |
| --- | --- | --- |
| Certain | same key, same value | same text in the same call, e.g. both in `BindAction(…)` |
| Likely | subcategory (`Health\|Regen`): only the leading part is replaced | – |
| Possible | different letter case, or the same text under another key or in code | the same text in another call or in a U-macro |

If the new value contains spaces or special characters, unquoted places get quotes automatically. Values need no core redirect: categories and display names are editor display only.

## Batch tools

The **Tools** button in the header bar runs a change across many files at once. The whole source folder is backed up first, and the result can be undone like any rename.

- **Randomise function names** gives every function in the project a new random name. It is built on the same analysis as a single rename, so it keeps the project consistent: the declaration, every definition, every call across all files, the `_Implementation` / `_Validate` / `Execute_` variants, qualified calls (`Super::`, `MyClass::`) and name-as-text references used by reflection all change together. Each new name is unique and passes the C++ and Unreal naming rules. For reflected functions (`UFUNCTION`) a `+FunctionRedirects=…` line is added to `DefaultEngine.ini` so existing Blueprints keep calling the right function; afterwards the **Blueprints** button can write the new names permanently into the assets. Input-action strings such as `BindAxis("MoveForward", …)` and display texts are left untouched – only the C++ function and its references change. Functions whose name is fixed from outside keep it, and the preview lists them with the reason: overrides of engine functions such as `BeginPlay`, `SetupPlayerInputComponent` or `NativeConstruct` (recognised with or without the keyword `override`), `AnimNotify_…` functions and console commands (`UFUNCTION(Exec)`). Constructors, destructors and operators are skipped as well. A function bound by its name – `BindAction(Action, ETriggerEvent::Started, this, TEXT("Jump"))`, `BindUFunction`, timers by function name – is renamed inside the text too.
- **Remove comments** deletes every comment from the source files. Strings and code are never touched, a line comment takes its own blank line with it, and *Keep documentation comments* leaves `/** … */` and `///` in place.

Both tools work on the whole project or on a set of files you pick, show a full before/after preview, and report exactly what they changed.

## Blueprints

The app answers two questions separately:

- **Can a Blueprint use the symbol?** That is stated reliably by the C++ code: `UPROPERTY`, `UFUNCTION`, `UCLASS`, `USTRUCT`, `UENUM` with specifiers such as `BlueprintCallable`, `BlueprintReadWrite`, `EditAnywhere`, `BlueprintImplementableEvent`, `BindWidget`, `SaveGame` or `Config`. For each specifier the app explains what it means for a rename.
- **Is it actually used?** For this the app reads the name tables of all `.uasset` and `.umap` files in the `Content` folder. Unreal stores every name an asset uses in there. If name, class and module appear together in one asset, usage is almost certain; without the class it is likely or possible.

On request the app adds a **core redirect** to `Config/DefaultEngine.ini` (`ClassRedirects`, `StructRedirects`, `EnumRedirects` with `ValueChanges`, `PropertyRedirects`, `FunctionRedirects`). The editor then finds the symbol under its new name right away – the Blueprints keep working without being touched.

### Writing the new names permanently into the Blueprints

`.uasset` files are a version-dependent binary format. Patching them from outside would be a gamble with your content, so the app never writes to an asset itself. Instead it lets the engine do it. The **Blueprints** button in the header bar runs two steps and shows their output:

1. **Compile project** – calls the engine's build script for the editor target. If you prefer building in your IDE, skip this step.
2. **Resave assets** – starts `UnrealEditor-Cmd` with `-run=ResavePackages` for exactly the assets that contain the old name. Unreal loads them, applies the redirect and saves them.

Step 2 only makes sense with the compiled state of the renamed code. The app therefore compares the project's libraries in `Binaries` with the sources: if the project has not been compiled since the last change, it says so and offers **Compile, then resave** as one action. Otherwise the editor would either quit right away or run the code from before the rename, where the new names do not exist.

If a step fails, the dialog names the reason in plain words – project not compiled, compile errors, a Blueprint that no longer finds a function, a read-only asset, a crash – and lists the decisive log lines. The editor's complete log of the run is kept in `<Project>/Saved/UERefactorStudio/Logs/ResavePackages.log`.

Afterwards the app reads the name tables again and shows per asset whether the old name is gone. Only then does it offer to remove the redirect. If the old name stays in an asset, simply keep the redirect – it costs nothing.

- The engine is located through the `.uproject` (Epic Games Launcher, registry for source builds). If that fails, choose the engine folder once by hand.
- The Unreal Editor has to be closed while this runs.
- The affected assets are backed up before saving. If you later undo the rename, they go back to their old state as well.
- This part has been tested with a stand-in for the editor, not against a real engine installation. Both commands are shown in the dialog for reading and copying.

Two cases need manual work in the editor and are pointed out explicitly: `BindWidget` variables (the widget in the Widget Blueprint must have the same name) and renamed parameters of Blueprint functions (pin names).

## Rules that are checked

- **C++:** valid identifiers, reserved keywords, name collisions in the class including base and derived classes, hiding by parameters and local variables, overloads (renamed together), virtual functions with all overrides.
- **Unreal:** mandatory prefixes for reflected types (`A`, `U`, `F`), interface pairs `U…`/`I…`, `E` for enums, `b` for bool, PascalCase, letter case of reflected names, automatically assigned names (`_Implementation`, `_Validate`, `Execute_`).
- **Blocked:** functions that override an engine function (`BeginPlay`, `Tick` …) and everything that is not declared in the chosen folder.
- **Classes:** on request `MyActor.h` and `MyActor.cpp` are renamed too and all `#include` lines including `MyActor.generated.h` are adjusted.
- Encoding, BOM and line endings of every file are preserved.

## Backups

Before every rename the app backs up all source files of the folder, the build rules (`*.Build.cs`, `*.Target.cs`) and every other file it is about to change (`.ini`, `.uproject`). Backups live in `<Project>/Saved/UERefactorStudio/Backups`, i.e. outside of `Source`, so Unreal does not compile the copies. Without a `.uproject` they live in the app's user folder; the path is shown in the status bar.

- **Undo** in the header bar reverts the last rename.
- **Backups** lists all states for restoring or deleting. "Back up now" creates one by hand.
- Before every restore the current state is backed up itself, so a restore can be undone too.
- If a rename fails halfway, the saved state is put back immediately.
- Renamed files and folders are part of this: undoing a module rename moves the folder back, and redoing it moves it forward again.

## Limits

The app analyses the code itself, without a compiler and without engine headers. That makes it fast (3000 files in under a second) and independent of build settings, but it has limits:

- Object types are derived from declarations, `Cast<T>`, `auto`, loops and Unreal containers. Where that fails – return values of engine functions, a custom `operator[]` – the place appears as "Likely" or "Possible" instead of "Certain".
- Names that only a macro assembles (`##`) are not found. Arguments of unknown macros count as "Possible".
- In `#if … #else` blocks the first branch is evaluated structurally. Occurrences in the `#else` branch count as "Possible".
- Blueprint detection checks names, it does not evaluate graphs. A match without a class reference may be something else with the same name.
- Texts in code have no meaning that could be checked. Whether `TEXT("Muzzle")` is a socket name an asset knows as well, the app cannot tell – it points this out for calls such as `BindAction(…)`.
- Read-only files (for example not checked out in Perforce) are detected and left alone – check them out first.
- The compiler has the last word: build once after renaming. If it reports a missed place, use "Undo" or run a second pass with that place selected.

## Development

```
npm test        # 29 end-to-end tests of the engine, no dependencies needed
npm start       # run the app (needs npm install)
npm run smoke   # start the app, open the sample project, select a symbol, exit
```

The tests work on a copy of the sample project and cover resolving, renaming symbols, files, modules and values, core redirects, backup and restore, encodings, Blueprint detection, updating assets (with a stand-in editor), both languages and difficult Unreal constructs. The assets in the sample project are placeholders with a name table in the Unreal format; they cannot be opened in the editor.

```
main.js, preload.js   window and bridge to the UI (Electron)
engine/               lexer, parser, project index, usage search, values, files, modules, rules, Blueprint detection,
                      engine integration, rename, backups – plain Node.js without dependencies
engine/locales/       translations (English is the source language)
renderer/             user interface (HTML, CSS, JavaScript without a framework)
sample/DemoProject/   sample project
test/                 tests
```

### Releases

There is one release per version. To publish a new one, raise `version` in `package.json`, add a `## X.Y.Z` section to `CHANGELOG.md` and push to `main`. GitHub Actions then builds the Windows installer, the portable `.exe` and the macOS `.dmg` files and publishes them as release `vX.Y.Z` with the changelog section as release notes. Pushing the tag `vX.Y.Z` by hand works as well. Every push also runs the tests and a smoke test of the real app on Windows and macOS.

### Translations

English texts in the source are the keys. To add a language, copy `engine/locales/de.json`, translate the values and register the file in `engine/i18n.js`.

## License

MIT
