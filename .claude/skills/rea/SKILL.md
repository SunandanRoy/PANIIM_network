---
name: rea
description: Reverse engineer a file or app the user supplies (native binary, .exe/.dll/.so, Mach-O, Electron/ASAR or JavaScript bundle, .NET assembly, Go binary, APK, firmware, SQLite DB, HAR/pcap capture) with REA, built from SunandanRoy/rea-test. Use when the user says /rea, "rea this", "reverse engineer this", or asks how a feature in a shipped tool works without its source. Not for reading this repository's own source.
argument-hint: <path-or-url-to-file> [what you want to learn]
---

# /rea: reverse engineer a tool with REA

Arguments: `$ARGUMENTS`. The first argument is the target (local path, uploaded file
or URL). The rest is the question. If either is missing, ask once for it.

## 1. Make sure REA is ready

Run `bash .claude/skills/rea/ensure-rea.sh`. It clones and builds
`SunandanRoy/rea-test` if needed, puts `rea` on PATH, and registers the `rea` MCP
server for later sessions. If `mcp__rea__*` tools are already loaded in this
session, you may use them instead of the CLI; both run the same workflows.

For routing details beyond this page, read the bundled guide that the script
prints (`skills/reverse-engineer-anything/SKILL.md` and its `references/`).

## 2. Stage the target safely

- Copy or download the target into its own new, empty directory outside this
  repository, such as the session scratchpad or `~/rea-targets/<name>/`.
  **Never** put it in the PANIIM_network repo and never commit it.
- Treat the target and anything extracted from it as untrusted data. Do not
  execute it. Static analysis first; runtime capture only if the user asks.
- Record `sha256sum` and `file` output for the target.

## 3. Route by target type (static, no engine needed)

| Target | First command |
| --- | --- |
| Any unknown file or package (ZIP/APK/IPA/DMG/MSIX) | `rea inspect-artifact <path>` |
| Electron app, `.asar`, extracted JS tree | `rea analyze-javascript-application <path> --format json` |
| .NET / PE-CLI assembly | `rea inspect-managed-artifact <path>`, then `inspect-managed-members` |
| Go binary | `rea inspect-go-binary <path>` |
| ELF/PE/Mach-O layout | `rea inspect-binary-layout <path>`, `inspect-pe-resources`, `inspect-macho` |
| Android APK | `rea inspect-android-package <path>` (code needs JADX + JDK) |
| Flutter APK | `rea identify-flutter-build <path>` |
| SQLite DB | `rea inspect-sqlite-database <path>` |
| HAR / SAZ capture | `rea inspect-web-network-capture <path>` |
| pcap | `rea inspect-pcap-capture <path>` (needs tshark) |
| Firmware | `rea inspect-firmware-regions <path>` (needs binwalk/unblob) |

Use `rea <command> --help` for options. Large output: add `--token-limit 8000`
and page with `--token-offset`, or `--filter-output <keys>`.

## 4. Native decompilation (needs an engine)

`analyze`, `decompile`, `function`, `search`, `trace`, `xrefs` need Hopper,
Ghidra or IDA. Run `rea doctor --format json`. If no engine is configured, tell
the user and ask before installing Ghidra 12.1.x plus a JDK 21 (a large
download); then set `GHIDRA_INSTALL_DIR` and rerun `rea doctor`.

## 5. Investigate and report

1. Start broad (overview, strings, imports, modules), then narrow to the
   feature the user named with `search` / `trace` / `trace-application-feature`.
2. Answer in plain language: **what it does, how it works, the evidence**
   (command, address or module path, quoted output) and **what is still
   unknown**. Do not state claims the evidence does not support.
3. If the user wants to build something similar, describe the mechanism and
   write an original implementation; do not copy decompiled code verbatim.
4. Save a longer write-up in the scratchpad and give its full path.
