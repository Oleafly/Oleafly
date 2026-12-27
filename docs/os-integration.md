# Opening folders and files from the operating system

Oleafly can open a folder, or a LaTeX, Typst or Markdown file, that the operating system hands it: from Finder, File Explorer, a Linux file manager, the Dock, or a second launch of the app. All of these end up in the same queue of open requests (`src-tauri/src/open_request.rs`), so the folder gets the same checks as **Open folder…** in the library.

## macOS

- The bundle declares `public.folder` as a document type with the Editor role and the `Alternate` rank (`src-tauri/tauri.macos.conf.json`). Dropping a folder on the Dock icon or running `open -a Oleafly <folder>` opens it. Oleafly never becomes the default app for folders.
- The bundle also declares `.tex` and `.typ` (Editor role, `Default` rank) and `.md`, `.markdown`, `.qmd` and `.Rmd` (Editor role, `Alternate` rank) by extension. Finder lists Oleafly under **Open With** for all of them. The `Alternate` rank keeps Oleafly from becoming the default for Markdown just because no other app claims it.
- Oleafly never changes a default app at launch. A few seconds after the first launch of a release build it asks once, in a card, which of LaTeX, Typst, Markdown, and Quarto and R Markdown files it should open. Only types Oleafly isn't already the default for are listed, and Markdown starts unticked. `default_apps_offered` in `~/.oleafly/system-integration.json` is written before the card shows, so it never comes back. **Settings › General › System** has a row per type with **Make default**, which calls `LSSetDefaultRoleHandlerForContentType` on that click only. On macOS 26.4 and later, macOS confirms the change itself when another app was chosen for that type; the call returns 0 straight away and the row checks again when the window gets focus. A type no installed app declares has only a dynamic `dyn.*` type, which LaunchServices rejects with -50, so its row explains how to pick Oleafly in Finder instead. 0.4.13 claimed these types at every launch until all four calls succeeded, which repeated the macOS prompt on every start for anyone without a `.typ` type. Debug builds, e2e builds and runs with `OLEAFLY_DATA_DIR` set never ask.
- LaunchServices hands the folder over as `RunEvent::Opened`. The `system-integration` plugin passes `file://` URLs to the queue and drops anything else. On a cold start the event arrives before any window exists. The queue is already there by then, so the request waits until the window picks it up.
- The Finder right-click entry is a Quick Action. **Settings › General › System** writes `~/Library/Services/Open in Oleafly.workflow`, which runs `/usr/bin/open -b <bundle id> "$@"`. Oleafly writes the workflow files itself rather than copying them out of the app bundle, and then clears `com.apple.quarantine` from each one, so Gatekeeper doesn't block it. After the first folder someone opens with **Open folder…**, the app offers to add it. It asks once.
- A new Quick Action appears under Services right away, but Finder leaves it out of the Quick Actions menu until the user turns it on in Quick Actions › Customize. Settings reads that switch with `defaults export pbs -` and never writes the `pbs` domain. The `NSServicesStatus` key it looks up is built from the installed workflow's `CFBundleIdentifier` and menu title, so a change of app language doesn't send it to the wrong entry. While the switch is off, the row says how to turn it on and checks again when the window gets focus. If the switch is already on from an earlier install, the offer card's confirmation skips that step. A `CFBundleIdentifier` from another build marks the row as needing attention, and Repair rewrites both files to match. A menu title in another language doesn't.
- Folders opened in place show up in the Dock's Recents menu through `noteNewRecentDocumentURL`.
- A second launch from Terminal reaches the running app through the single-instance socket. The socket lives in the per-user temporary folder, not `/tmp`, and a launch only connects to a socket owned by the same user.

## Windows

- On launch, release builds write `HKCU\Software\Classes\Directory\shell\Oleafly` and `HKCU\Software\Classes\Directory\Background\shell\Oleafly`. Each key gets the label, the app's icon and the command `"<Oleafly.exe>" --open-folder "%V"`. There is no verb for drives.
- Every launch compares the keys with the running copy and rewrites them if they differ, for example after an update or a switch between the NSIS and MSI installers. Debug builds, e2e builds and runs with `OLEAFLY_DATA_DIR` set never touch the registry.
- The switch in **Settings › General › System** removes the keys and remembers that in `~/.oleafly/system-integration.json`, so the next launch doesn't put them back.
- The NSIS uninstaller (`src-tauri/windows/hooks.nsh`) removes both keys when they point at the copy being uninstalled. During an update it leaves them alone.
- The MSI installer (`src-tauri/windows/explorer-menu.wxs`) does the same. An uninstall removes both keys when they point at the copy being uninstalled, and an upgrade leaves them alone.
- On Windows 11 the entry is under **Show more options**. A top-level entry needs a signed MSIX package.
- The NSIS installer (`src-tauri/windows/hooks.nsh`) and the MSI (`src-tauri/windows/explorer-menu.wxs`) register `.tex`, `.typ`, `.md`, `.markdown`, `.qmd` and `.Rmd` under each extension's `OpenWithProgids`, each with its own ProgID (`Oleafly.tex`, `Oleafly.md`, …) whose open command is `"<Oleafly.exe>" "%1"`. They never set an extension's default, so Windows asks once, the next time the user opens such a file, whether to use the new app. They also register Oleafly under `RegisteredApplications` with its file types, so **Make default** in Settings opens Windows Settings on Oleafly's Default apps page, the way browsers do. Windows keeps the user's choice in the hash-protected `UserChoice` key, which Settings reads to show whether Oleafly is the default. 0.4.13's installers set the `.md` and `.markdown` defaults to Oleafly; the 0.4.14 installer clears those two values when they still name Oleafly. Uninstalling removes this install's ProgIDs and registration.

## Linux

- The .deb and .rpm launchers come from `src-tauri/linux/main.desktop`, with `Exec=oleafly-desktop %F`. They name the app instead of its `/usr/bin` path so a Flatpak can ship the same files under `/app`: Flatpak rewrites `Exec` to `flatpak run --command=<first word>`, and an absolute path would point into the runtime. The `oleafly` command finds the app in its own folder for the same reason. They never list `inode/directory`, so Oleafly can't become the default folder handler.
- The AppImage has its own launcher (`src-tauri/linux/appimage.desktop`) with `Exec=oleafly-desktop %F`. AppRun runs the first word of `Exec`, and an absolute path there would start whatever copy sits at that path instead of the one inside the AppImage.
- The .deb and .rpm launcher lists `text/x-tex`, `text/vnd.typst`, `text/markdown`, `text/x-quarto` and `text/x-r-markdown` in `MimeType=`. File managers then offer Oleafly for `.tex`, `.typ`, `.md`, `.qmd` and `.Rmd` files, plus the other extensions those types cover, such as `.sty` and `.markdown`. The packages also install `/usr/share/mime/packages/oleafly.xml`, which defines `text/vnd.typst` for `*.typ`, with `text/x-typst` as its alias, `text/x-quarto` for `*.qmd` and `text/x-r-markdown` for `*.Rmd`. shared-mime-info has had Typst only since 2.4, where it was `text/x-typst`; 2.5 renamed it `text/vnd.typst`. Debian 12 ships 2.2, so without this file a `.typ` file gets either the old name or no type at all.
- The AppImage's menu entry carries the same `MimeType=` line. While Oleafly keeps that entry, it also keeps `~/.local/share/mime/packages/oleafly.xml` up to date and runs `update-mime-database` when that file changes, and `update-desktop-database` when the entry does.
- Oleafly asks once, as on macOS, and **Make default** in Settings puts Oleafly's desktop entry first on that type's line in `[Default Applications]` of `~/.config/mimeapps.list` (or under `$XDG_CONFIG_HOME`), keeping the apps listed after it. **Stop using Oleafly** takes only Oleafly's entry off the line. A package names `Oleafly.desktop`; an AppImage names its own menu entry. 0.4.13 added Oleafly for Markdown on the first launch without asking. On its first launch 0.4.14 removes a `text/markdown=` line that names only Oleafly, if 0.4.13 recorded that claim, and records `default_apps_policy` before it touches anything. Desktop-specific files such as `gnome-mimeapps.list` win over `mimeapps.list` anyway.
- The .deb and .rpm also install a Dolphin service menu (`/usr/share/kio/servicemenus/oleafly-open-folder.desktop`) and a Nemo action (`/usr/share/nemo/actions/oleafly-open-folder.nemo_action`). They do nothing on systems without those file managers.
- **Settings › General › System** can write user-level files:
  - Dolphin and Nemo actions for an AppImage or any copy that didn't come from a package. These point at `$APPIMAGE`.
  - A GNOME Files script in `~/.local/share/nautilus/scripts`. Scripts behave the same in Nautilus 42 and 43 or later. The GTK 4 port in 43 changed the Python extension API, which Oleafly doesn't use.
  - A hidden `<identifier>.open-folder.desktop` entry with `MimeType=inode/directory`, which lists Oleafly under **Open With** for folders. It is only offered when `xdg-mime query default inode/directory` already names a file manager, and Oleafly never runs `xdg-mime default`.
- `src-tauri/src/system_integration/tests.rs` checks that the shipped files match the Rust code that writes the user-level copies, translated names included.
- Inside a Flatpak, which Oleafly learns from `/.flatpak-info`:
  - The single-instance D-Bus name starts with the Flatpak app ID, because a sandboxed app may only own names under its own ID. A second launch, or a file opened from the file manager, goes to the running copy.
  - Start at sign-in is unavailable for quick capture and the research helper. The autostart entry would land in the sandbox's private config folder, where the desktop never reads it.
  - The quick capture command shown for a desktop shortcut on Wayland is `flatpak run <app id> --quick-capture`.
  - **Settings › General › System** lists no file manager entries, because the sandbox can't see the host's file managers and the Flatpak's exported launcher already lists the file types. Its shell command row shows `flatpak run --command=oleafly-cli <app id>` instead of offering to install a command the host can't run.

## Opening a file

A file from the system opens the folder that holds it, with the same checks as a folder, then opens in a tab. If that folder is inside a project already in the library, that project opens. If the folder has no clear main document, the file becomes it. A file sitting directly in Desktop, Documents, Downloads or another standard user folder still opens, with that folder as the project, even though **Open folder…** turns those folders down as too broad. The home folder, temporary folders and app data are still refused.

## Arguments and second launches

The app accepts `--open-folder <path>`, `--open-folder=<path>` and bare paths. Relative paths resolve against the working directory of the process that received them. When the app is already running, the single-instance plugin forwards a new launch's arguments and working directory, and the running app queues them the same way.

`--goto <file>:<line>` or `--goto <file>:<line>:<column>` opens a file and puts the cursor there. It is what a PDF viewer calls for inverse search. **Settings › General › System** shows the full command to paste into the viewer.

## Which window opens it

Every window runs in the one Oleafly process, and Rust decides which window gets each folder from the system (`src-tauri/src/project_windows.rs`):

- If the folder's project is already open in a window, that window comes to the front, and a file from the system opens in it. A project never opens in two windows.
- Otherwise the folder goes to a window that shows only the Library, the one used last if there are several.
- Otherwise Oleafly opens a new window for it. Several folders that arrive together each get their own window, and files from one folder go to the same window.
- A second launch without a path brings the last used window to the front.

**Open folder…**, Open Recent and the Library open a project in the current window, as before. **Open Folder in New Window…** (File menu and the command palette) and **Open in new window** on a Library card open it in a new window instead, unless it is already open somewhere.
