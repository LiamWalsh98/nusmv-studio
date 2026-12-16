# NuSMV Studio

Edit SMV models, check properties with NuSMV, and step through counterexamples on a state graph. Your models stay on your computer.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./docs/images/editor-dark.webp">
  <img src="./docs/images/editor-light.webp" alt="Studio checks a traffic light model. Green is reachable from every state. The claim that the light never turns yellow fails." width="100%">
</picture>

## Install

[Download NuSMV Studio](https://github.com/LiamWalsh98/nusmv-studio/releases/latest).

| Platform | Installation |
| --- | --- |
| macOS · Apple Silicon | Open the DMG. Drag **NuSMV Studio** to **Applications**. |
| Windows · x64 | Run the EXE. Select **Install**, then **Finish**. |
| Linux · x64 | Give the AppImage execute permission and run it. |

The Windows installer is unsigned. The Mac app has an ad hoc signature and is not notarized. Both systems may show a warning. Each release includes a `SHA256SUMS` file for checking downloads.

## Check a model

1. Open **Settings** and install NuSMV, or select your existing NuSMV executable.
2. Open an `.smv` file and select **Check**.
3. Read the results in **Properties**. If a property fails, select a counterexample state to see it on the graph.
4. Press the right arrow to follow the trace. Press the left arrow to go back.

Use **Export counterexample** for CSV or JSON. Use **Export graph** for SVG, PNG, or Graphviz DOT.

In the traffic light example, state 1.2 changes the light from red to green. One step later, yellow disproves `AG light != yellow`.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./docs/images/trace-dark.webp">
  <img src="./docs/images/trace-light.webp" alt="The counterexample walker highlights green between red and yellow. State changes shows the previous and current values of light." width="100%">
</picture>

[User guide](docs/user-guide.md) · [Build from source](docs/build.md)

## License

The [MIT License](LICENSE) covers original Studio code. Code adapted from the NuSMV language plugin retains its [EPL-1.0 license](runtime/licenses/NuSMV-plugin.txt). See the [third-party notices](runtime/licenses/NOTICE.txt) for source links and icon licenses.
