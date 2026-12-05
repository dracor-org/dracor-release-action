# DraCor Release Action

GitHub action preparing releases of [DraCor](https://dracor.org) corpora.

Releasing a new corpus version should be as easy as running a workflow. This
action:

1. determines the version of the release from the existing tags,
2. creates `CITATION.cff` from `corpus.xml` if the corpus has none yet,
3. checks `corpus.xml`, `CITATION.cff` and, if present, `.zenodo.json` for
   consistency,
4. updates version and release date in `CITATION.cff` (and `.zenodo.json`) and
   adds the concept DOI to `corpus.xml` and `CITATION.cff` when given,
5. commits these changes to the default branch,
6. creates a draft GitHub release with generated release notes, and
7. explains in the job summary how to complete the release.

Publishing the draft release is left to a human. With the
[Zenodo GitHub integration](https://zenodo.org/account/settings/github/)
switched on for the repository, publishing makes Zenodo archive the release and
assign it a DOI.

## Usage

Add the following workflow as `.github/workflows/release.yml` to the corpus
repository. The [newdracor](https://github.com/dracor-org/newdracor) template
already includes it.

```yaml
name: Release

on:
  workflow_dispatch:
    inputs:
      version:
        description: 'Version (leave empty to determine automatically)'
        required: false
      bump:
        description: 'Version part to increment'
        type: choice
        options: [auto, patch, minor, major]
        default: auto
      concept-doi:
        description: 'Concept DOI from Zenodo (for the first stable release)'
        required: false
      license:
        description: 'Licence to add where it is missing'
        type: choice
        options:
          [
            none,
            CC0-1.0,
            CC-BY-4.0,
            CC-BY-SA-4.0,
            CC-BY-NC-4.0,
            CC-BY-NC-SA-4.0,
          ]
        default: none
      dry-run:
        description: 'Only check and show the planned changes'
        type: boolean
        default: false

permissions:
  contents: write

jobs:
  release:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@<sha> # v7.0.1

      - uses: dracor-org/dracor-validate-action@<sha> # v3.1.1
        with:
          files: tei/*.xml
          schema: dracor

      - uses: dracor-org/dracor-release-action@<sha> # v1.0.0
        with:
          version: ${{ inputs.version }}
          bump: ${{ inputs.bump }}
          concept-doi: ${{ inputs.concept-doi }}
          license: ${{ inputs.license }}
          dry-run: ${{ inputs.dry-run }}
```

The workflow must run on the default branch. The action pushes the release
commit with the credentials stored by `actions/checkout` (by default the
workflow token), so the default branch must not be protected against pushes from
GitHub Actions.

### Inputs

| Input          | Description                                                  | Default        |
| -------------- | ------------------------------------------------------------ | -------------- |
| `version`      | Version to release, bare SemVer like `1.2.0` or `2.0.0-rc.1` | (automatic)    |
| `bump`         | `auto`, `patch`, `minor` or `major`                          | `auto`         |
| `concept-doi`  | Concept DOI from Zenodo, with or without `https://doi.org/`  |                |
| `license`      | Licence to add where it is missing, see [Licence](#licence)  | (no change)    |
| `dry-run`      | Only check and report the planned changes                    | `false`        |
| `github-token` | Token for creating the draft release                         | `github.token` |

### Outputs

`version`, `prerelease`, `commit` and `release-url`.

## Versions

Tags are bare [SemVer](https://semver.org) versions without a `v` prefix.
Existing tags with a `v` prefix are recognized when determining the next
version.

With `bump: auto` the version is determined as follows:

| Latest release | Next version |
| -------------- | ------------ |
| none           | `1.0.0-rc.1` |
| `1.0.0-rc.1`   | `1.0.0`      |
| `1.2.0`        | `1.3.0`      |

`bump: patch` or `bump: major` increments the respective part instead.

A manually chosen `version` must directly follow the latest release. After
`1.2.0` the versions `1.2.1`, `1.3.0` and `2.0.0` are allowed, as well as
release candidates of these (`2.0.0-rc.1`), but not `1.5.0`. Release candidates
must use the form `-rc.N`.

## The first release

Zenodo creates the concept DOI of a corpus, which stands for all its versions,
only when the first release is archived. To have this DOI in the first stable
release, a corpus is released in two steps (see
[dracor-schema#207](https://github.com/dracor-org/dracor-schema/issues/207)):

1. Switch on the repository in the
   [Zenodo GitHub settings](https://zenodo.org/account/settings/github/).
2. Run the Release workflow. It prepares the release candidate `1.0.0-rc.1`.
   Publish the draft release.
3. Copy the concept DOI from the Zenodo record ("Cite all versions").
4. Run the Release workflow again with that DOI as `concept-doi`. It adds the
   DOI to `corpus.xml` (`<idno type="doi">` in the `publicationStmt`) and
   `CITATION.cff` and prepares `1.0.0`. Publish the draft release.

For a corpus that has been released before but has no DOI in `corpus.xml`, run
the workflow with `bump: patch` and the `concept-doi` of the existing Zenodo
record.

## Creating CITATION.cff

If the corpus has no `CITATION.cff`, the action creates one from `corpus.xml`
and commits it with the release:

| `CITATION.cff` | `corpus.xml` (`teiHeader`)                                          |
| -------------- | ------------------------------------------------------------------- |
| `title`        | `titleStmt/title`, followed by `title[@type="acronym"]` in brackets |
| `authors`      | `titleStmt/editor`, with the ORCID from `@ref`                      |
| `identifiers`  | the GitHub repository                                               |
| `url`          | `https://dracor.org/` and the corpus name                           |
| `abstract`     | `encodingDesc/projectDesc`                                          |
| `license`      | `publicationStmt/availability/licence/@target`                      |

The release fails if `corpus.xml` has no title, no `editor` or no licence that
can be mapped to an SPDX identifier. Editor names given as plain text are split
at the last space into given and family names, with a warning. For names like
"Gimena del Rio Riande" use `persName`:

```xml
<editor ref="https://orcid.org/0000-0002-1421-4320">Frank Fischer</editor>
<editor>
  <persName><forename>Gimena</forename> <surname>del Rio Riande</surname></persName>
</editor>
```

Affiliations and keywords other than the defaults can be added to the created
file afterwards.

## Licence

With the `license` input the action adds a licence wherever it is missing:

- a `LICENSE` file with the legal code (from [licenses/](licenses/)),
- `<licence target="…">` in the `availability` of the `publicationStmt` in
  `corpus.xml`, which is also corrected to the canonical URL, e.g.
  `https://creativecommons.org/publicdomain/zero/1.0/` for CC0,
- `license` in `CITATION.cff` and `.zenodo.json`.

The licences in use in DraCor corpora can be chosen: `CC0-1.0`, `CC-BY-4.0`,
`CC-BY-SA-4.0`, `CC-BY-NC-4.0` and `CC-BY-NC-SA-4.0`. The input only adds a
missing licence. If any of these files already declares a different licence, the
release fails, since changing the licence of a published corpus should be a
deliberate change by hand.

A release also fails if `corpus.xml` declares no licence and the `license` input
is not given, so that no release reaches Zenodo without a licence. Set the
licence with the first release.

## Checks

The action fails with a list of errors if any of these checks fail:

- `corpus.xml`
  - has a corpus name and a repository URL matching the repository
  - has no placeholders from the template
  - has at most one DOI `idno`, a bare DOI without resolver
  - declares a licence (or gets one from the `license` input)
  - has a concept DOI for the first stable release after a release candidate
- `CITATION.cff`
  - exists or can be created from `corpus.xml` (see above)
  - is valid according to the CFF 1.2.0 schema
  - has no placeholders from the template
  - has no Zenodo DOI differing from the concept DOI
  - has GitHub URLs matching the repository
  - has a license matching the licence in `corpus.xml`
- `.zenodo.json`
  - is valid JSON without a `doi`
  - has a license matching the licence in `corpus.xml`
  - has a `language` matching one of the languages in the `langUsage` of
    `corpus.xml`, if both give one (`deu` matches `de`, `dan` matches `da-NO`)
- `LICENSE` (or `LICENSE.md`, `LICENSE.txt`, `COPYING`), if present
  - is not the legal code of a licence other than the one in `corpus.xml`.
    Creative Commons legal codes are recognised by their heading, like
    `Attribution 4.0 International`; a file that is not recognised, e.g. a short
    notice, only gives a warning
- `license`
  - does not differ from a licence already declared in one of the files
- `concept-doi`
  - is a DOI, does not differ from a DOI already in `corpus.xml`
  - is a concept DOI and not the DOI of a single version (checked with the
    Zenodo API)
- `version`, see above

Warnings are given for less critical problems, like a deprecated root element in
`corpus.xml`, titles that do not match, or a missing DOI for later releases.
Since Zenodo uses `.zenodo.json` instead of `CITATION.cff` when both exist, the
action also warns when there is a `.zenodo.json`.

Validating the TEI files is left to
[dracor-validate-action](https://github.com/dracor-org/dracor-validate-action),
which should run before this action in the release workflow.

## Development

See [CLAUDE.md](CLAUDE.md) for the commands. `dist/` is committed and must be
regenerated with `pnpm run package` after changing the sources.

To release a new version of the action, run `pnpm run all`, commit, and create a
release with a bare SemVer tag on GitHub.
