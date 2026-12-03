import { describe, expect, it } from 'vitest';
import { formatSummary, SummaryData } from '../src/summary.js';

const data: SummaryData = {
  version: '1.0.0-rc.1',
  latest: null,
  prerelease: true,
  dryRun: false,
  errors: [],
  warnings: [],
  changes: ['CITATION.cff: version 1.0.0-rc.1, date-released 2026-12-03'],
  doi: null,
  releaseUrl: 'https://github.com/dracor-org/testdracor/releases/1',
};

describe('formatSummary', () => {
  it('explains how to get the concept DOI after a release candidate', () => {
    const md = formatSummary(data);
    expect(md).toMatch(/This is the first release/);
    expect(md).toMatch(/\[draft release\]\(https:\/\/github.com/);
    expect(md).toMatch(/Zenodo GitHub settings.*\*\*before\*\*/);
    expect(md).toMatch(/"Cite all versions"/);
    expect(md).toMatch(/`concept-doi` to prepare 1\.0\.0\./);
  });

  it('links the Zenodo record for stable releases', () => {
    const md = formatSummary({
      ...data,
      version: '1.1.0',
      latest: '1.0.0',
      prerelease: false,
      doi: '10.5281/zenodo.123',
    });
    expect(md).toMatch(/Previous release: 1\.0\.0/);
    expect(md).toMatch(/https:\/\/doi.org\/10\.5281\/zenodo\.123/);
    expect(md).not.toMatch(/Cite all versions/);
  });

  it('lists errors and no next steps', () => {
    const md = formatSummary({ ...data, errors: ['broken'], warnings: ['hm'] });
    expect(md).toMatch(/### Errors\n\n- broken/);
    expect(md).toMatch(/### Warnings\n\n- hm/);
    expect(md).not.toMatch(/Next steps/);
  });

  it('describes the planned changes of a dry run', () => {
    const md = formatSummary({ ...data, dryRun: true, releaseUrl: undefined });
    expect(md).toMatch(/\(dry run\)/);
    expect(md).toMatch(/### Planned changes/);
    expect(md).toMatch(/Nothing was committed/);
  });
});
