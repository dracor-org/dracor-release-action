import { readFileSync } from 'fs';
import { describe, expect, it } from 'vitest';
import {
  createCitation,
  readCitation,
  updateCitation,
  validateCitation,
} from '../src/citation.js';
import { readCorpus } from '../src/corpus.js';

const fixture = (name: string) =>
  readFileSync(`__fixtures__/corpora/${name}/CITATION.cff`, 'utf-8');

// corpus.xml of a fixture with the given editors added to the titleStmt
const corpus = (name: string, editors = '') =>
  readCorpus(
    readFileSync(`__fixtures__/corpora/${name}/corpus.xml`, 'utf-8').replace(
      '</titleStmt>',
      `${editors}</titleStmt>`
    )
  );

const update = { version: '1.1.0', date: '2026-12-03' };
const doi = '10.5281/zenodo.123';

// lines removed and added by an update, ignoring unchanged lines
function changes(before: string, after: string) {
  const a = before.split('\n');
  const b = after.split('\n');
  return {
    removed: a.filter((l) => !b.includes(l)),
    added: b.filter((l) => !a.includes(l)),
  };
}

describe('readCitation', () => {
  it('reads the template and finds its placeholders', () => {
    const info = readCitation(fixture('newdracor'));
    expect(info.title).toBe('New Drama Corpus (NewDraCor)');
    expect(info.version).toBeNull();
    expect(info.dois).toEqual([]);
    expect(info.licenses).toEqual(['CC0-1.0']);
    expect(info.placeholders).toEqual(
      expect.arrayContaining(['Firstname', 'Lastname', 'dracor.org/new'])
    );
  });

  it('reads DOIs and URLs', () => {
    const info = readCitation(fixture('caldracor'));
    expect(info.dois).toEqual(['10.5281/zenodo.15039503']);
    expect(info.urls).toEqual([
      'https://dracor.org/cal',
      'https://github.com/dracor-org/caldracor',
    ]);
    expect(info.placeholders).toEqual([]);
  });

  it('rejects invalid YAML', () => {
    expect(() => readCitation('title: [')).toThrow(/not valid YAML/);
  });
});

describe('validateCitation', () => {
  it('accepts a valid file', () => {
    expect(validateCitation(readCitation(fixture('ardracor')).data)).toEqual(
      []
    );
  });

  it('reports schema errors', () => {
    const errors = validateCitation({ 'cff-version': '1.2.0', title: 'x' });
    expect(errors.join()).toMatch(/must have required property 'authors'/);
  });
});

describe('createCitation', () => {
  const editors =
    '<editor ref="https://orcid.org/0000-0002-1421-4320">Frank Fischer</editor>' +
    '<editor><persName><forename>Gimena</forename> ' +
    '<surname>del Rio Riande</surname></persName></editor>' +
    '<editor>Ove Üllar Viesemann</editor>';

  it('creates a valid CITATION.cff from corpus.xml', () => {
    const { text, errors, warnings } = createCitation(
      corpus('gershdracor', editors),
      'dracor-org/gershdracor'
    );
    expect(errors).toEqual([]);
    const info = readCitation(text as string);
    expect(validateCitation(info.data)).toEqual([]);
    expect(info.data).toMatchObject({
      title: 'German Shakespeare Drama Corpus (GerShDraCor)',
      type: 'dataset',
      authors: [
        {
          'given-names': 'Frank',
          'family-names': 'Fischer',
          orcid: 'https://orcid.org/0000-0002-1421-4320',
        },
        { 'given-names': 'Gimena', 'family-names': 'del Rio Riande' },
        { 'given-names': 'Ove Üllar', 'family-names': 'Viesemann' },
      ],
      url: 'https://dracor.org/gersh',
      license: 'CC0-1.0',
    });
    expect(info.urls).toContain('https://github.com/dracor-org/gershdracor');
    expect(info.data.abstract).toMatch(
      /^Edited by Frank Fischer\. .* GitHub\. Explore the corpus in the DraCor frontend: https:\/\/dracor\.org\/gersh$/
    );
    // only the plain-text names were split
    expect(warnings).toEqual([
      expect.stringMatching(/"Frank Fischer" was split/),
      expect.stringMatching(/"Ove Üllar Viesemann" was split/),
    ]);
  });

  it('can be updated for the release', () => {
    const { text } = createCitation(
      corpus('gershdracor', editors),
      'dracor-org/gershdracor'
    );
    const after = updateCitation(text as string, { ...update, doi });
    expect(after).toMatch(
      /# version and date-released are set by the release workflow\nversion: '1.1.0'\ndate-released: '2026-12-03'\n$/
    );
    expect(readCitation(after).dois).toEqual([doi]);
  });

  it('fails without editors or licence', () => {
    const { text, errors } = createCitation(
      corpus('caldracor'),
      'dracor-org/caldracor'
    );
    expect(text).toBeNull();
    expect(errors).toEqual([
      expect.stringMatching(/cannot be created.*no <editor>/),
      expect.stringMatching(
        /cannot be created.*declares no licence\. Run .* license input/
      ),
    ]);
  });

  it('fails with an unknown licence', () => {
    const info = corpus('gershdracor', editors);
    info.licence = { target: 'https://example.org/licence', text: '' };
    expect(createCitation(info, 'dracor-org/gershdracor').errors).toEqual([
      expect.stringMatching(/licence https:\/\/example.org\/licence is not/),
    ]);
  });
});

describe('updateCitation', () => {
  it('fills in the template and removes commented-out fields', () => {
    const before = fixture('newdracor');
    const after = updateCitation(before, { ...update, doi });
    expect(changes(before, after)).toEqual({
      removed: [
        '  # - type: doi',
        "  #   value: '10.5281/zenodo.0000000'",
        "# version: '1.0.0-rc.1'",
        "# date-released: 'yyyy-mm-dd'",
      ],
      added: [
        '  - type: doi',
        `    value: '${doi}'`,
        "version: '1.1.0'",
        "date-released: '2026-12-03'",
      ],
    });
    expect(readCitation(after).dois).toEqual([doi]);
  });

  it('adds the version before date-released', () => {
    const after = updateCitation(fixture('ardracor'), update);
    expect(after).toMatch(/\nversion: '1.1.0'\ndate-released: '2026-12-03'\n$/);
  });

  it('keeps double quotes and a missing final newline', () => {
    const before = fixture('caldracor');
    const after = updateCitation(before, { ...update, doi });
    expect(changes(before, after)).toEqual({
      removed: [
        '    value: "10.5281/zenodo.15039503"',
        'version: "v3.0.0"',
        'date-released: "2026-03-19"',
      ],
      added: [
        `    value: "${doi}"`,
        'version: "1.1.0"',
        'date-released: "2026-12-03"',
      ],
    });
    expect(after.endsWith('\n')).toBe(false);
  });

  it('does not touch folded text or comments', () => {
    for (const name of ['ardracor', 'gershdracor']) {
      const before = fixture(name);
      const { removed } = changes(
        before,
        updateCitation(before, { ...update, doi })
      );
      expect(removed.every((l) => l.startsWith('date-released'))).toBe(true);
    }
  });

  it('keeps DOIs that are not from Zenodo', () => {
    const before = `cff-version: 1.2.0
identifiers:
  - type: doi
    value: 10.1000/paper
`;
    const after = updateCitation(before, { ...update, doi });
    expect(readCitation(after).dois).toEqual([doi, '10.1000/paper']);
  });

  it('adds identifiers if there are none', () => {
    const after = updateCitation('cff-version: 1.2.0\n', { ...update, doi });
    expect(readCitation(after).dois).toEqual([doi]);
  });

  it('adds a missing license but keeps an existing one', () => {
    const added = updateCitation('cff-version: 1.2.0\n', {
      ...update,
      license: 'CC-BY-4.0',
    });
    expect(readCitation(added).licenses).toEqual(['CC-BY-4.0']);
    expect(
      updateCitation("cff-version: 1.2.0\n# license: 'CC0-1.0'\n", {
        ...update,
        license: 'CC-BY-4.0',
      })
    ).not.toContain('#');
    const kept = updateCitation('cff-version: 1.2.0\nlicense: CC0-1.0\n', {
      ...update,
      license: 'CC-BY-4.0',
    });
    expect(readCitation(kept).licenses).toEqual(['CC0-1.0']);
  });

  it('fills in empty values', () => {
    const after = updateCitation(
      'cff-version: 1.2.0\nversion:\ndate-released:\n',
      update
    );
    expect(after).toBe(
      "cff-version: 1.2.0\nversion: '1.1.0'\ndate-released: '2026-12-03'\n"
    );
  });

  it('keeps CRLF line endings when adding lines', () => {
    const before =
      'cff-version: 1.2.0\r\nidentifiers:\r\n  - type: url\r\n    value: u\r\n';
    const after = updateCitation(before, { ...update, doi });
    expect(after.replace(/\r\n/g, '')).not.toContain('\n');
    expect(readCitation(after).dois).toEqual([doi]);
    expect(
      updateCitation('cff-version: 1.2.0\r\n', { ...update, doi })
    ).not.toMatch(/[^\r]\n/);
  });

  it('keeps comments about the release workflow', () => {
    const comment =
      '# version and date-released are set by the release workflow';
    const after = updateCitation(`cff-version: 1.2.0\n${comment}\n`, update);
    expect(after).toBe(
      `cff-version: 1.2.0\n${comment}\nversion: '1.1.0'\ndate-released: '2026-12-03'\n`
    );
  });

  it('updates a top-level doi', () => {
    const after = updateCitation(
      "cff-version: 1.2.0\ndoi: '10.5281/zenodo.1'\n",
      { ...update, doi }
    );
    expect(readCitation(after).data.doi).toBe(doi);
  });
});
