# NuSMV Studio

Edit SMV models, check properties with NuSMV, and step through counterexamples on a state graph. Your models stay on your computer.

## Install

[Download NuSMV Studio](https://github.com/LiamWalsh98/nusmv-studio/releases/latest).

| Platform | Installation |
| --- | --- |
| macOS · Apple Silicon | Open the Light or Dark DMG. Drag **NuSMV Studio** to **Applications**. |
| Windows · x64 | Run the EXE installer. |
| Linux · x64 | Give the AppImage execute permission and run it. |

## Check a model

1. Open **Settings** and install NuSMV, or select your existing NuSMV executable.
2. Open an `.smv` file and select **Check**.
3. Read the results in **Properties**. If a property fails, select a counterexample state to see it on the graph.
4. Press the right arrow to follow the trace. Press the left arrow to go back.

For a model to try, see the [NuSMV examples](https://nusmv.fbk.eu/examples.html).

[User guide](docs/user-guide.md) · [Build from source](docs/build.md)
