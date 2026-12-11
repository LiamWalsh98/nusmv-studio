# NuSMV Studio

Open or write an SMV model, inspect its state graph as you edit, and run NuSMV on the current buffer. Check results include each property verdict, counterexample traces, and the original checker output.

## Run the app

Open **NuSMV Studio.app** from the packaged macOS build. Open **Settings** to choose an existing NuSMV executable or install a compatible release. The editor, syntax highlighting, icons, and archive tools ship with the app. Model text stays on your computer.

Use **File → Open** to load an SMV file. Press **⌘ Enter** on macOS or **Ctrl Enter** on Windows and Linux to check it. Save the file with **⌘ S** or **Ctrl S**.

New and Open keep the other models in tabs above the editor. Click **+** after the last tab, or press **⌘T** on macOS and **Ctrl+T** on Windows or Linux, to open a blank tab. Each tab keeps its edits, undo history, cursor, and check results. Use **Ctrl+Tab** or **Ctrl+Shift+Tab** to switch, and **⌘W** on macOS or **Ctrl+W** on Windows and Linux to close the active tab. Studio reopens saved tabs on launch.

The arrow beside **Check** opens **Check options**. Choose one property or all properties, set the time and memory budgets, and optionally enable cone of influence reduction. The selector uses the current editor buffer and NuSMV's own property numbering. The main Check button runs all properties with your last budgets and reduction setting. When reduction is enabled, a counterexample may contain only the variables relevant to its property. Models declaring COMPUTE use the full model to preserve quantitative path lengths.

If a saved model has a matching variable order file beside it (for example, `key10.smv` and `key10.ord`), Studio passes the order to NuSMV. You can disable it in Check options. The [official example collection](https://nusmv.fbk.eu/examples.html) includes orders for several large benchmarks.

Verification enables dynamic variable reordering and skips eager computation of the full reachable set. The live graph yields to verification. If a check reaches its time, memory or output limit, Studio stops NuSMV, marks the run incomplete, and displays any verdicts already received. Checks default to 30 seconds and 1 GiB. Studio samples the NuSMV process every 750 milliseconds, so brief memory spikes can exceed the budget.

## Workspace

On first use, **Create a new workspace** opens a native picker with `~/Projects/NuSMV` suggested. **Open existing workspace** opens a folder and shows its contents in the explorer. **File → New Project** opens a system picker at your workspace. Choose where to create the project and name its folder. Use **File → Choose Workspace Folder** to change the default later. **Add Project Folder** attaches an existing folder in place.

Use the graph’s Back and Forward buttons or Ctrl+Z and Ctrl+Shift+Z while the graph has focus to revisit states in the current tab. During a counterexample, the inspector shows the previous and next recorded visits and the values that changed between them.

Studio restores your projects and the active saved tab on launch. Opening a model from Finder takes precedence.

Use **View → Toggle Project Explorer** (⌘B or Ctrl+B) and **View → Toggle Properties and Output** (⌘Shift+J or Ctrl+Shift+J) to show or hide either pane. Right-click an explorer file or folder for its actions. Right-click empty explorer space to create a project or add a folder.

## State graph

The overview shows reachable model states and their transitions. A small dot labeled **Initial** points to each allowed starting state. A double outline marks a state with no enabled successor. Selecting a state fills its circle. An arrow combines input choices that lead to the same destination. If the full graph exceeds the drawing or computation budget, the panel reports the limit. You can still check properties.

Click a state or press Enter on it to open the graph walker. Its predecessors, successors, and values appear below the graph. Click a neighboring state to follow the transition. The back arrow or Escape returns to the overview.

Hover over a source reference or place the caret on it to highlight matching states. Selecting a graph state highlights matching assignments and comparisons in the editor.

After a failed check, each counterexample visit in Properties groups the state with the input that led to it. Select the visit to center its node, highlight the incoming transition, and inspect its inputs and state values under **Values**. Drag the inspector’s top edge to change its height or its column dividers to resize **Incoming**, **Outgoing**, and **Values**. When the full graph is unavailable or cannot identify the trace unambiguously, the walker shows the recorded transitions. The selected property identifies that view as trace-only.

While a counterexample is selected, the walker shows its current trace position. In either the graph or the trace list, Right or Down advances one state and Left or Up goes back. With Vim enabled, L/J advances and H/K goes back. Clicking the next or previous recorded node also steps through the trace. If both steps reach the same node, clicking it advances. Other neighbors open the ordinary graph walker. In Properties, expand a visit to inspect its reported state values and transition inputs. Dotted fields are grouped under their instance names.

## Appearance

Open **Settings → Appearance** to choose from 15 bundled themes. Classic, the original Studio palette, is the default. Each theme has separate light and dark Base16 palettes for the editor. **System** follows the operating system. Themes use Studio’s existing interface and editor fonts.

Selecting a preset applies its palette, graph background, button style, and node glow together. You can then override the background, buttons, glow, or accent color. **Save as theme** stores the combination under a new name and inherits the preset’s syntax colors. **Reset overrides** returns to the selected preset. The selected theme, color mode, and saved presets live in `~/.nusmv-studio-themes.json`. Copy this file to another machine while Studio is closed to take your themes with you.

## Updates

Use **Settings** to check the engine and the application separately. The engine installer reads the [official NuSMV catalog](https://nusmv.fbk.eu/downloads.html). On macOS it skips the 2.7.1 archive because that file contains an Intel executable with MacPorts dependencies. Version 2.7.0 runs natively on Apple Silicon using the GMP library included in the app.

Open **Settings → Updates** to check the public stable release feed. Use **Download update** to stage a release and **Restart and install** to apply it. Automatic downloads check at launch and every six hours while Studio is open. Automatic installation applies a downloaded update on a normal quit, after the unsaved-document prompt. Both preferences start off.

Download the macOS Apple Silicon ZIP, Windows x64 installer, or Linux x64 AppImage from [GitHub Releases](https://github.com/LiamWalsh98/nusmv-studio/releases). Private releases require a GitHub account with repository access.

GitHub Actions runs the unit tests and probes a downloaded NuSMV engine on all three platforms for pushes and pull requests. For a release, set the package and lockfile version, commit and push the source, then run `bash scripts/release.sh` from a clean checkout with the Jiggicons CLI authenticated. This stages the compiled renderer in a private draft and pushes the matching version tag. The release workflow packages each binary, runs the desktop smoke tests, and publishes all three downloads and SHA-256 checksums together.

## Build from source

Use Node.js 24 or newer and npm. On a fresh checkout, authenticate the Jiggicons CLI with your licence using `npx jiggicons login` before the first build. The build fetches the listed Jiggicons into the ignored `ui/jiggicons/` cache. It generates the interface SVGs in `dist/ui/assets/icons/` and bundles the animations for offline use.

```sh
npm ci
npm start
```

Run `npm run package` to create a desktop build for the current host in `release/`. The packaged editor, graph and model checker have been exercised on Apple Silicon macOS, Windows Server 2025 x64 (NuSMV 2.7.1), and Ubuntu 24.04 x64 (NuSMV 2.7.0). The Apple Silicon package includes GMP for the compatible Mac engine. On other systems, the upstream engine may require additional system libraries.

On macOS, quit Studio and run `npm run install:mac` after packaging to replace the copy in `~/Applications`. The installer checks for a running copy before replacing it.

On Linux, install `bsdtar` (the `libarchive-tools` package on Ubuntu) for the archive tests. Run `npm test` with NuSMV on PATH. Set the NUSMV environment variable to test a specific executable.

Run `node scripts/smoke.mjs "<path to packaged executable>"` to exercise the packaged editor with a real NuSMV binary.

The syntax highlighter comes from the NuSMV Langium plugin. The interface uses Jiggicons. License notices ship with the app.

## Vim editing

Turn on **Settings → Editing → Vim keybindings**. The status bar shows the mode and accepts searches and Ex commands. Use `i` to insert, Escape or Ctrl-[ to return to Normal mode, `:w` to save, and `:q` to close the current tab. Use `:bn` and `:bp` to switch tabs.

Use `:set rnu` for relative line numbers and `:set nornu` to turn them off. Other supported options include `number` (`nu`), `cursorline` (`cul`), `wrap`, and `scrolloff` (`so`). For example, `:set nu! so=3` toggles absolute numbering and keeps three lines around the cursor. Use `:set rnu?` to inspect a value. Studio saves these options in `~/.nusmv-studio-themes.json`. Use `:setlocal` for the current tab only.

On long lines in Normal mode, use **zH** or **zL** to scroll left or right by half the editor width. A count repeats the distance.

In Normal mode, press **Ctrl-W**, release it, then press **H**, **J**, **K**, or **L** to focus the pane to the left, below, above, or right. Ctrl-W followed by W cycles through visible panes. Inside the explorer, use J/K to move, H/L to collapse or expand, and Enter to open. In the graph, H/J/K/L browse states and Enter opens the walker.

Studio imports literal Normal, Insert and Visual mappings from your vimrc and Neovim init.vim or init.lua, including local Lua modules, leader keys and NvChad general mappings. Restart Studio or toggle Vim off and on to reread them. Lua callbacks, plugin commands, expression mappings and conditional configuration require a native Vim or Neovim runtime. Studio's Vim mode is bundled and works without either executable.

## Autocomplete

Type an identifier to see suggestions, or choose **Model → Show Completions** (⌘J on macOS, Ctrl+J on Windows and Linux). Ctrl+Space also opens the list when the operating system makes that shortcut available. Use the arrow keys to select a suggestion and Tab or Enter to insert it.

Press **F12** on a name, or **⌘-click** it (**Ctrl-click** on Windows and Linux), to jump to its declaration in the current tab. The editor’s context menu offers **Go to Definition** and **Go to Declaration**. Both land on the declared name. Vim Normal mode also supports `gd` and `gD`. In the graph overview and the graph walker, click a variable name below a node to jump to its declaration. Click a named enum value to jump to that member in the variable’s type. Both also support the **Go to Declaration** context menu. Keyboard users can focus a node, Tab to a variable, and press Enter. The jump selects the declared name in the editor and keeps your place in the graph.

After you pause typing, Studio colors references to match their declarations in the current file. For example, in `lamp.active`, the module instance uses its variable color and a member declared with `DEFINE` uses its definition color.

The list uses the unsaved buffer. For example, after a module instance named `lamp`, type `lamp.` to see its members. In an enum assignment, the declared values appear first. Module declarations with parameters offer a constructor snippet. Suggestions marked with an ellipsis insert a template with editable fields. Use Tab and Shift+Tab to move between fields.

The bundled completion worker uses the grammar and scope code adapted from the NuSMV VS Code plugin at revision `f1fa0cb`. It runs locally without a checker or language-server executable. To regenerate `language/generated` after editing the grammar, run `npm exec --package=langium-cli@4.2.1 -- langium generate`.
