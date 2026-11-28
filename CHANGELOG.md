# Changelog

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
