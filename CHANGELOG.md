# Changelog

All notable changes to `os-lint` by Lofty Tech Labs are documented in this file.

## [1.0.0] - 2026-12-28

### Added
- Initial production release of `os-lint` ("Write anywhere. Run everywhere.") with zero runtime dependencies.
- 7 core compatibility rules: `no-inline-env`, `no-unix-commands`, `no-posix-subshell`, `reserved-windows-names`, `case-collision`, `import-case-mismatch`, and `long-windows-path`.
- 15 advanced compatibility rules across npm scripts, JavaScript/TypeScript source code, and repository configuration.
- Shared bounded-concurrency project scanner supporting `.gitignore`, `.oslintignore`, nested monorepo `package.json` files, and `oslint.config.json`.
- Clean terminal reporter (`NO_COLOR`, TTY, narrow width, and `--fix-preview` aware) and stable JSON reporter (`schemaVersion: 1`).
- Programmatic TypeScript/ESM API (`scan`, rule registry, config validation, custom rules).
- Reproducible benchmark suite for 100 to 50,000 files and cross-platform GitHub Actions CI matrix.
