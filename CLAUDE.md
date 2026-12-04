# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with
code in this repository.

## Project

GitHub Action preparing releases of DraCor corpus repositories: it determines
the next version, checks `corpus.xml`, `CITATION.cff` and `.zenodo.json`,
updates version, release date and concept DOI, commits to the default branch and
creates a draft GitHub release. See [README.md](README.md) for the release
procedure it implements.

The tooling mirrors
[dracor-validate-action](https://github.com/dracor-org/dracor-validate-action),
but this is a **JavaScript action** (`runs.using: node24`), so the bundled
`dist/index.js` is committed. CI fails if it is out of date.

## Commands

- `pnpm install` — install dependencies
- `pnpm test` — run Vitest tests
- `pnpm exec vitest __tests__/version.test.ts` — run a single test file
- `pnpm run lint` — ESLint
- `pnpm run format:write` / `format:check` — Prettier
- `pnpm run package` — Rolldown-bundle `src/index.ts` → `dist/index.js`
- `pnpm run all` — format, lint, typecheck, test with coverage, package (run
  before committing)

## Architecture

- [src/main.ts](src/main.ts) — orchestration: inputs, tags and releases via
  Octokit, git via `@actions/exec`, job summary
- [src/version.ts](src/version.ts) — version determination and validation of
  manually chosen versions (pure functions)
- [src/corpus.ts](src/corpus.ts) — reads `corpus.xml` with `@xmldom/xmldom` +
  `xpath` using the same XPaths as the DraCor API, inserts the DOI `idno` with a
  text edit
- [src/citation.ts](src/citation.ts) — reads and validates `CITATION.cff`
  (schema in [src/schemas/](src/schemas/)); updates are text edits at the source
  ranges of the parsed YAML nodes. `createCitation` writes a new file from
  `corpus.xml` for corpora that have none; `main.ts` then runs it through the
  same checks as an existing one
- [src/license.ts](src/license.ts) — the licences of the `license` input, their
  legal codes in [licenses/](licenses/) (read at runtime relative to the module,
  not bundled) and recognising a LICENSE file by its heading
- [src/zenodo.ts](src/zenodo.ts), [src/doi.ts](src/doi.ts) — `.zenodo.json` and
  DOI helpers (including the concept DOI check against the Zenodo API)
- [src/checks.ts](src/checks.ts) — cross-file consistency checks
- [src/summary.ts](src/summary.ts) — job summary and next steps

Files are never re-serialized: `CITATION.cff` and `corpus.xml` are edited in
place so comments, folded text, quoting, line endings and a missing final
newline are preserved. The tests in
[**tests**/citation.test.ts](__tests__/citation.test.ts) check this against real
corpus files in [**fixtures**/corpora/](__fixtures__/corpora/), which keep their
original line endings (see [.gitattributes](.gitattributes)).

## Testing conventions

Tests mock `@actions/core`, `@actions/exec` and `@actions/github` via
[**fixtures**/](__fixtures__/). Vitest hoists `vi.mock()` calls above the
imports, so the module under test is loaded via `await import(...)` after the
mocks are declared. Source imports use explicit `.js` extensions.
[**tests**/main.test.ts](__tests__/main.test.ts) runs the action in a temporary
copy of a fixture corpus.
