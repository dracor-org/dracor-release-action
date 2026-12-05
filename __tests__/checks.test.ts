import { readFileSync } from 'fs';
import { describe, expect, it, vi } from 'vitest';
import {
  checkMetadata,
  CheckOptions,
  normalizeRepoUrl,
  primaryLanguage,
} from '../src/checks.js';
import { readCitation, updateCitation } from '../src/citation.js';
import { readCorpus, setCorpusDoi } from '../src/corpus.js';
import { licenseText } from '../src/license.js';
import { readZenodo } from '../src/zenodo.js';

const fixture = (name: string, file: string) =>
  readFileSync(`__fixtures__/corpora/${name}/${file}`, 'utf-8');

// a fetch that answers like Zenodo for a concept record
const zenodoFetch = (conceptdoi: string) =>
  vi.fn(
    async () =>
      new Response(JSON.stringify({ conceptdoi }), {
        headers: { 'Content-Type': 'application/json' },
      })
  ) as unknown as typeof fetch;

const options: CheckOptions = {
  repository: 'dracor-org/ardracor',
  doiInput: '',
  requireDoi: false,
  prerelease: false,
  fetchFn: zenodoFetch('10.5281/zenodo.123'),
};

function ardracor(doi?: string) {
  let xml = fixture('ardracor', 'corpus.xml');
  let cff = fixture('ardracor', 'CITATION.cff');
  if (doi) {
    xml = setCorpusDoi(xml, doi);
    cff = updateCitation(cff, { version: '1.0.0', date: '2026-01-01', doi });
  }
  return { corpus: readCorpus(xml), citation: readCitation(cff) };
}

describe('normalizeRepoUrl', () => {
  it.each([
    'https://github.com/dracor-org/GerDraCor',
    'https://github.com/dracor-org/gerdracor/',
    'https://github.com/dracor-org/gerdracor.git',
    'https://github.com/dracor-org/gerdracor#readme',
    'git@github.com:dracor-org/gerdracor.git',
  ])('normalizes %s', (url) => {
    expect(normalizeRepoUrl(url)).toBe('github.com/dracor-org/gerdracor');
  });
});

describe('checkMetadata', () => {
  it('passes a released corpus with a few warnings', async () => {
    const { corpus, citation } = ardracor();
    const result = await checkMetadata(corpus, citation, null, options);
    expect(result.errors).toEqual([]);
    expect(result.doi).toBeNull();
    expect(result.warnings.join('\n')).toMatch(/deprecated/);
    expect(result.warnings.join('\n')).toMatch(/No concept DOI/);
  });

  it('reports the placeholders of the template', async () => {
    const result = await checkMetadata(
      readCorpus(fixture('newdracor', 'corpus.xml')),
      readCitation(fixture('newdracor', 'CITATION.cff')),
      null,
      { ...options, repository: 'dracor-org/foodracor', prerelease: true }
    );
    const errors = result.errors.join('\n');
    expect(errors).toMatch(/corpus.xml: template placeholder "New Drama/);
    expect(errors).toMatch(/CITATION.cff: template placeholder "Firstname"/);
    expect(errors).toMatch(/newdracor does not match/);
    expect(errors).toMatch(/does not match the repository/);
  });

  it('requires a DOI after a release candidate', async () => {
    const { corpus, citation } = ardracor();
    const result = await checkMetadata(corpus, citation, null, {
      ...options,
      requireDoi: true,
    });
    expect(result.errors).toEqual([
      expect.stringMatching(/No concept DOI.*concept-doi/),
    ]);
  });

  it('does not require a DOI for a release candidate', async () => {
    const { corpus, citation } = ardracor();
    const result = await checkMetadata(corpus, citation, null, {
      ...options,
      prerelease: true,
    });
    expect(result.warnings.join()).not.toMatch(/No concept DOI/);
  });

  it('accepts a concept DOI as input', async () => {
    const { corpus, citation } = ardracor();
    const result = await checkMetadata(corpus, citation, null, {
      ...options,
      requireDoi: true,
      doiInput: 'https://doi.org/10.5281/zenodo.123',
    });
    expect(result.errors).toEqual([]);
    expect(result.doi).toBe('10.5281/zenodo.123');
  });

  it('rejects a version DOI', async () => {
    const { corpus, citation } = ardracor();
    const result = await checkMetadata(corpus, citation, null, {
      ...options,
      doiInput: '10.5281/zenodo.124',
    });
    expect(result.errors).toEqual([
      expect.stringMatching(/single version.*10\.5281\/zenodo\.123/),
    ]);
  });

  it('warns if Zenodo cannot be reached', async () => {
    const { corpus, citation } = ardracor();
    const result = await checkMetadata(corpus, citation, null, {
      ...options,
      doiInput: '10.5281/zenodo.123',
      fetchFn: vi.fn(async () => {
        throw new Error('offline');
      }) as unknown as typeof fetch,
    });
    expect(result.errors).toEqual([]);
    expect(result.warnings.join()).toMatch(/could not verify.*offline/);
  });

  it('rejects an invalid or a changed DOI', async () => {
    const invalid = ardracor();
    expect(
      (
        await checkMetadata(invalid.corpus, invalid.citation, null, {
          ...options,
          doiInput: 'zenodo.123',
        })
      ).errors
    ).toEqual([expect.stringMatching(/not a valid DOI/)]);

    const { corpus, citation } = ardracor('10.5281/zenodo.123');
    const result = await checkMetadata(corpus, citation, null, {
      ...options,
      doiInput: '10.5281/zenodo.999',
    });
    expect(result.errors).toEqual([
      expect.stringMatching(/already has the DOI 10\.5281\/zenodo\.123/),
    ]);
  });

  it('compares DOIs case-insensitively', async () => {
    const { corpus, citation } = ardracor('10.5281/zenodo.123');
    const result = await checkMetadata(corpus, citation, null, {
      ...options,
      doiInput: '10.5281/ZENODO.123',
      fetchFn: zenodoFetch('10.5281/ZENODO.123'),
    });
    expect(result.errors).toEqual([]);
  });

  it('uses the DOI from corpus.xml', async () => {
    const { corpus, citation } = ardracor('10.5281/zenodo.123');
    const result = await checkMetadata(corpus, citation, null, {
      ...options,
      requireDoi: true,
    });
    expect(result.errors).toEqual([]);
    expect(result.doi).toBe('10.5281/zenodo.123');
  });

  it('reports a different DOI in CITATION.cff', async () => {
    const { corpus } = ardracor('10.5281/zenodo.123');
    const citation = readCitation(
      updateCitation(fixture('ardracor', 'CITATION.cff'), {
        version: '1.0.0',
        date: '2026-01-01',
        doi: '10.5281/zenodo.999',
      })
    );
    const result = await checkMetadata(corpus, citation, null, options);
    expect(result.errors).toEqual([
      expect.stringMatching(/zenodo\.999 differs/),
    ]);
  });

  it('suggests the DOI from CITATION.cff', async () => {
    const corpus = readCorpus(fixture('caldracor', 'corpus.xml'));
    const citation = readCitation(fixture('caldracor', 'CITATION.cff'));
    const result = await checkMetadata(corpus, citation, null, {
      ...options,
      repository: 'dracor-org/caldracor',
    });
    expect(result.errors).toEqual([
      expect.stringMatching(/declares no licence/),
    ]);
    const warnings = result.warnings.join('\n');
    expect(warnings).toMatch(/CITATION.cff has 10\.5281\/zenodo\.15039503/);
    expect(warnings).toMatch(/cff-version 1.3.0 is not supported/);
  });

  it('compares the licences', async () => {
    const { corpus } = ardracor();
    const citation = readCitation(
      fixture('ardracor', 'CITATION.cff').replace(
        'license: CC0-1.0',
        'license: CC-BY-4.0'
      )
    );
    const result = await checkMetadata(corpus, citation, null, options);
    expect(result.errors).toEqual([
      expect.stringMatching(/license CC-BY-4.0 does not match.*CC0-1.0/),
    ]);
  });

  it('requires a licence', async () => {
    const { citation } = ardracor();
    const corpus = readCorpus(
      fixture('ardracor', 'corpus.xml').replace(
        /<availability>[\s\S]*<\/availability>/,
        ''
      )
    );
    const result = await checkMetadata(corpus, citation, null, options);
    expect(result.errors).toEqual([
      expect.stringMatching(
        /declares no licence\. Run .* license input set to one of CC0-1.0, CC-BY-4.0/
      ),
    ]);
    expect(result.warnings.join()).not.toMatch(/licence/);
  });

  it('leaves a missing licence to the license input and CITATION.cff', async () => {
    const { citation } = ardracor();
    const corpus = readCorpus(
      fixture('ardracor', 'corpus.xml').replace(
        /<availability>[\s\S]*<\/availability>/,
        ''
      )
    );
    for (const o of [
      { licenseInput: true },
      { citationMissingReported: true },
    ]) {
      const result = await checkMetadata(corpus, citation, null, {
        ...options,
        ...o,
      });
      expect(result.errors).toEqual([]);
    }
  });

  it('warns about an unrecognised licence', async () => {
    const { citation } = ardracor();
    const corpus = readCorpus(fixture('ardracor', 'corpus.xml'));
    corpus.licence = { target: 'https://example.org/licence', text: '' };
    const result = await checkMetadata(corpus, citation, null, options);
    expect(result.errors).toEqual([]);
    expect(result.warnings).toContainEqual(
      expect.stringMatching(
        /licence https:\/\/example.org\/licence is not recognised/
      )
    );
  });

  it('requires CITATION.cff', async () => {
    const { corpus } = ardracor();
    const result = await checkMetadata(corpus, null, null, options);
    expect(result.errors).toEqual([
      expect.stringMatching(/CITATION.cff is missing/),
    ]);
  });

  it('checks .zenodo.json', async () => {
    const { corpus, citation } = ardracor();
    const zenodo = readZenodo(
      JSON.stringify({
        title: 'Something else',
        license: { id: 'cc-by-4.0' },
        doi: '10.5281/zenodo.1',
      })
    );
    const result = await checkMetadata(corpus, citation, zenodo, options);
    expect(result.errors).toEqual([
      expect.stringMatching(/remove "doi"/),
      expect.stringMatching(/license cc-by-4.0 does not match/),
    ]);
    expect(result.warnings.join('\n')).toMatch(
      /Zenodo uses .zenodo.json instead of CITATION.cff/
    );
  });

  it('compares the language of .zenodo.json and corpus.xml', async () => {
    const { citation } = ardracor();
    const corpus = readCorpus(
      fixture('ardracor', 'corpus.xml').replace(
        '</fileDesc>',
        '</fileDesc><profileDesc><langUsage>' +
          '<language ident="da-NO">Dano-Norwegian</language>' +
          '<language ident="nn">Nynorsk</language>' +
          '</langUsage></profileDesc>'
      )
    );
    const check = async (language?: string) =>
      (
        await checkMetadata(
          corpus,
          citation,
          readZenodo(JSON.stringify({ language })),
          options
        )
      ).errors;

    expect(await check('dan')).toEqual([]);
    expect(await check('nno')).toEqual([]);
    expect(await check()).toEqual([]);
    expect(await check('deu')).toEqual([
      expect.stringMatching(/language deu does not match.*\(da-NO, nn\)/),
    ]);
    // nothing to compare without langUsage
    const without = ardracor();
    expect(
      (
        await checkMetadata(
          without.corpus,
          without.citation,
          readZenodo('{"language": "deu"}'),
          options
        )
      ).errors
    ).toEqual([]);
  });
});

describe('checkMetadata: LICENSE', () => {
  const check = async (text: string, xml = fixture('ardracor', 'corpus.xml')) =>
    (
      await checkMetadata(readCorpus(xml), ardracor().citation, null, {
        ...options,
        licenseFile: { name: 'LICENSE', text },
      })
    ).errors;
  const noLicence = fixture('ardracor', 'corpus.xml').replace(
    /<availability>[\s\S]*<\/availability>/,
    ''
  );

  it('accepts the legal code of the licence in corpus.xml', async () => {
    expect(await check(licenseText('CC0-1.0'))).toEqual([]);
  });

  it('rejects the legal code of another licence', async () => {
    expect(await check(licenseText('CC-BY-4.0'))).toEqual([
      expect.stringMatching(/legal code of CC-BY-4.0, but .* CC0-1.0/),
    ]);
  });

  it('warns about an unrecognised licence file', async () => {
    const result = await checkMetadata(
      ardracor().corpus,
      ardracor().citation,
      null,
      {
        ...options,
        licenseFile: { name: 'LICENSE', text: 'GNU GENERAL PUBLIC LICENSE' },
      }
    );
    expect(result.errors).toEqual([]);
    expect(result.warnings).toContainEqual(
      expect.stringMatching(
        /could not be recognised as the legal code of CC0-1.0.*license: CC0-1.0/
      )
    );
  });

  it('asks for the licence in corpus.xml', async () => {
    expect(await check(licenseText('CC-BY-4.0'), noLicence)).toEqual([
      expect.stringMatching(/declares no licence\. Run .* license: CC-BY-4.0/),
    ]);
    expect(
      await check('Attribution-NonCommercial 3.0 Unported', noLicence)
    ).toEqual([
      expect.stringContaining(
        'Add <licence target="https://creativecommons.org/licenses/by-nc/3.0/">CC BY-NC 3.0</licence> to the <availability>'
      ),
    ]);
  });
});

describe('primaryLanguage', () => {
  it.each([
    ['de', 'de'],
    ['deu', 'de'],
    ['ger', 'de'],
    ['de-AT', 'de'],
    ['grc', 'grc'],
    ['1', '1'],
  ])('maps %s to %s', (tag, language) => {
    expect(primaryLanguage(tag)).toBe(language);
  });
});
