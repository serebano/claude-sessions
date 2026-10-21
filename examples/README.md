# Examples

Wiring `bin/handoff-state.sh` to a usage monitor. The flag names (`--config-dir`, `--threshold`, `--on-pause`, `--on-resume`) follow https://github.com/serebano/claude-usage; check your monitor's `--help` and adapt.

- `launchd/` macOS LaunchAgent, one per session.
- `systemd/` Linux user unit template, one instance per session.

Replace `WORKSPACE` and `HOME_DIR` (launchd does not expand `~` or `$HOME`) and `%h/work` (systemd) with your own absolute paths.
