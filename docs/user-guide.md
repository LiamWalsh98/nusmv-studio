# Studio user guide

## Open a model

1. Open **Settings**. Install NuSMV or select an existing NuSMV executable.
2. Choose **File → Open** and select an SMV file.
3. Select **Check** to check the model, including any unsaved edits.

Use **Create a new workspace** to choose a folder for your projects. Studio suggests `~/Projects/NuSMV`. Use **Open existing workspace** to open a folder you already have. **File → New Project** creates a project wherever you choose. **Add Project Folder** adds an existing folder to the explorer.

Each model opens in its own tab. Each tab keeps its edits, undo history, cursor position, and check results. Studio restores your projects and saved tabs when you reopen it. A file you open from Finder takes focus.

| Action | macOS | Windows and Linux |
| --- | --- | --- |
| Check the model | ⌘ Enter | Ctrl+Enter |
| Save the file | ⌘ S | Ctrl+S |
| Open a blank tab | ⌘ T | Ctrl+T |
| Close the current tab | ⌘ W | Ctrl+W |
| Show or hide the explorer | ⌘ B | Ctrl+B |
| Show or hide Properties and Output | ⌘ Shift J | Ctrl+Shift+J |

Use Ctrl+Tab and Ctrl+Shift+Tab to switch tabs on all platforms.

## Check properties

**Check** runs all properties. To check one property, select the arrow beside **Check**. Use **Check options** to change the time and memory limits. The defaults are 30 seconds and 1 GiB. Studio samples memory every 750 milliseconds. Brief spikes can exceed the limit.

If a check reaches a limit, Studio stops NuSMV and marks the run incomplete. **Properties** keeps the verdicts NuSMV already returned. **Output** shows the checker log.

For large models, you can enable *cone of influence reduction* in **Check options**. NuSMV can then omit variables outside the selected property's scope. Studio uses the full model for `COMPUTE` properties to preserve path lengths. If a saved model has a matching variable order file, Studio uses it by default. For example, save `counter.ord` beside `counter.smv`.

## Read the state graph

A circle represents a state. An arrow shows a possible transition. Several inputs can produce the same transition.

| Mark | Meaning |
| --- | --- |
| Dot labeled **Initial** | Its arrow points to an allowed starting state. |
| Double outline | The state has no enabled successor. |
| Filled circle | You selected this state. |

Select a state to open the graph walker. Select a neighboring state to follow a transition. Use Escape to return to the overview. With the graph focused, use Ctrl+Z and Ctrl+Shift+Z to revisit earlier or later selections.

Hover over a reference in the editor to highlight matching states. Select a state to highlight related code. Click a variable or enum value in a graph label to jump to its declaration. If the full graph exceeds its limit, you can still check properties.

## Follow a counterexample

1. In **Properties**, expand the failed property.
2. Select a **State** entry to open that visit in the graph walker.
3. Press Right or Down to advance one visit. Press Left or Up to return one visit.

**Transition inputs** shows the input values for the step into the selected state. **State changes** compares variable values in the previous and current states. Expand an instance name to inspect its fields.

Clicking the next or previous recorded node also moves through the trace. If both visits lead to the same node, clicking it advances. Click another neighbor to leave the trace and explore the graph. If Studio cannot match the trace to the full graph, the walker shows only the recorded transitions.

## Edit code

Type a name to see completions for the current file, including unsaved edits. Type a module instance name followed by a period to list its members. Use **Model → Show Completions** to open suggestions manually. Press Enter or Tab to insert a suggestion. Use Tab and Shift+Tab to move between template fields.

Press F12 on a name to jump to its declaration. You can also use ⌘-click on macOS or Ctrl-click on Windows and Linux. After you pause typing, Studio colors references to match their declarations.

### Vim controls

Enable **Settings → Editing → Vim keybindings**. Studio reads supported mappings from your Vim or Neovim configuration. Restart Studio or toggle Vim mode to reload them. Lua callbacks, plugin commands, and conditional mappings require a native Vim runtime.

| Keys | Action |
| --- | --- |
| `i` / Escape | Enter Insert mode / return to Normal mode. |
| `:w` / `:q` | Save the file / close the tab. |
| `:bn` / `:bp` | Select the next / previous tab. |
| `gd` or `gD` | Jump to the declaration. |
| `zH` / `zL` | Scroll left / right by half the editor width. |
| Ctrl-W, then H, J, K, or L | Focus the pane to the left, below, above, or right. |
| J or L / H or K | Advance / go back in a counterexample. |

Use `:set rnu` for relative line numbers and `:set nornu` to turn them off. Studio also supports `number`, `cursorline`, `wrap`, and `scrolloff`. Use `:setlocal` to change an option for the current tab.

## Appearance and updates

In **Settings → Appearance**, select a theme. Choose **System** to follow your computer's light or dark appearance. You can change the graph background, buttons, node glow, and accent color. Select **Save as theme** to keep your changes. **Reset overrides** restores the preset.

While Studio runs, the app icon uses the theme’s top bar color, graph pattern, and glow. On macOS, Finder uses the bundled Mojave Amber icon and its own light or dark appearance for the installer window.

Turn on **Nonchalance** to show Studio labels in lowercase. The switch is off by default. File names, model text, and custom theme names keep their capitalization.

**Settings → Updates** checks the public Studio release feed. For private releases, download the installer from [GitHub Releases](https://github.com/LiamWalsh98/nusmv-studio/releases). The NuSMV engine has a separate update control in **Settings**.
