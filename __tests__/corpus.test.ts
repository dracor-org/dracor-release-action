import { readFileSync } from 'fs';
import { describe, expect, it } from 'vitest';
import {
  licenceToSpdx,
  readCorpus,
  setCorpusDoi,
  setCorpusLicence,
} from '../src/corpus.js';

const fixture = (name: string) =>
  readFileSync(`__fixtures__/corpora/${name}/corpus.xml`, 'utf-8');

const header = (publicationStmt: string) => `<?xml version="1.0"?>
<teiHeader xmlns="http://www.tei-c.org/ns/1.0">
  <fileDesc>
    <titleStmt>
      <title>Test Drama Corpus</title>
    </titleStmt>
    <publicationStmt>
${publicationStmt}
    </publicationStmt>
  </fileDesc>
</teiHeader>
`;

describe('readCorpus', () => {
  it('reads the template', () => {
    const info = readCorpus(fixture('newdracor'));
    expect(info).toMatchObject({
      root: 'dracorCorpus',
      name: 'new',
      title: 'New Drama Corpus',
      repo: 'https://github.com/dracor-org/newdracor',
      dois: [],
      licence: {
        target:
          'https://creativecommons.org/share-your-work/public-domain/cc0/',
      },
    });
    expect(info.placeholders).toEqual([
      'New Drama Corpus',
      'Describe your corpus',
      'yyyy-mm-dd',
    ]);
  });

  it('reads a corpus with an URI idno and an idno for the repo', () => {
    const info = readCorpus(fixture('ardracor'));
    expect(info.name).toBe('ar');
    expect(info.repo).toBe('https://github.com/dracor-org/ardracor');
    expect(info.placeholders).toEqual([]);
  });

  it('reads a teiHeader root and DOIs in any capitalisation', () => {
    const info = readCorpus(
      header(`      <idno>test</idno>
      <idno type="DOI">10.5281/zenodo.123</idno>`)
    );
    expect(info.root).toBe('teiHeader');
    expect(info.name).toBe('test');
    expect(info.dois).toEqual([{ type: 'DOI', value: '10.5281/zenodo.123' }]);
  });

  it('reads editors, acronym and description', () => {
    const info = readCorpus(
      fixture('gershdracor').replace(
        '<title type="acronym">',
        `<editor ref="https://orcid.org/0000-0002-1421-4320">Frank
          Fischer</editor>
        <editor><persName><forename>Gimena</forename>
          <surname>del Rio Riande</surname></persName></editor>
        <editor/>
        <title type="acronym">`
      )
    );
    expect(info.title).toBe('German Shakespeare Drama Corpus');
    expect(info.acronym).toBe('GerShDraCor');
    expect(info.editors).toEqual([
      {
        text: 'Frank Fischer',
        forename: null,
        surname: null,
        ref: 'https://orcid.org/0000-0002-1421-4320',
      },
      {
        text: 'Gimena del Rio Riande',
        forename: 'Gimena',
        surname: 'del Rio Riande',
        ref: null,
      },
    ]);
    expect(info.description).toMatch(/^Edited by Frank Fischer\. This corpus/);
    expect(info.description).toMatch(/README on GitHub\.$/);
    expect(info.languages).toEqual([]);
  });

  it('reads the languages from langUsage', () => {
    const info = readCorpus(
      header('      <idno>test</idno>').replace(
        '</fileDesc>',
        `</fileDesc>
  <profileDesc>
    <langUsage>
      <language ident="da-NO">Dano-Norwegian</language>
      <language ident="nb">Norwegian</language>
    </langUsage>
  </profileDesc>`
      )
    );
    expect(info.languages).toEqual(['da-NO', 'nb']);
  });

  it('rejects malformed XML', () => {
    expect(() => readCorpus('<teiHeader>')).toThrow(/not well-formed/);
  });
});

describe('setCorpusDoi', () => {
  it('does not insert the DOI into a comment', () => {
    const xml = setCorpusDoi(
      header(`      <idno>test</idno> <!-- a note
        on two lines -->`),
      '10.5281/zenodo.123'
    );
    expect(xml).toContain(`      <idno>test</idno>
      <idno type="doi">10.5281/zenodo.123</idno> <!-- a note`);
    expect(readCorpus(xml).dois).toHaveLength(1);
  });

  it('keeps the indentation after a comment at the start of the line', () => {
    const xml = setCorpusDoi(
      header(`      <!-- name --><idno>test</idno>`),
      '10.5281/zenodo.123'
    );
    expect(xml).toContain(`      <!-- name --><idno>test</idno>
      <idno type="doi">10.5281/zenodo.123</idno>`);
  });

  it('ignores comment delimiters in CDATA', () => {
    const xml = setCorpusDoi(
      header(`      <p><![CDATA[ <!-- ]]></p>
      <idno>test</idno>
      <!-- note -->`),
      '10.5281/zenodo.123'
    );
    expect(readCorpus(xml).dois).toHaveLength(1);
  });

  it('ignores a DOI in a comment', () => {
    const xml = setCorpusDoi(
      header(`      <idno>test</idno>
      <!-- <idno type="doi">10.5281/zenodo.1</idno> -->`),
      '10.5281/zenodo.123'
    );
    expect(xml).toContain('<!-- <idno type="doi">10.5281/zenodo.1</idno> -->');
    expect(readCorpus(xml).dois).toEqual([
      { type: 'doi', value: '10.5281/zenodo.123' },
    ]);
  });

  it('inserts the DOI after the corpus name with the same indentation', () => {
    // this fixture has CRLF line endings, which must be kept
    const xml = setCorpusDoi(fixture('ardracor'), '10.5281/zenodo.123');
    expect(xml).toContain(
      '        <idno type="URI" xml:base="https://dracor.org/">ar</idno>\r\n' +
        '        <idno type="doi">10.5281/zenodo.123</idno>\r\n' +
        '        <idno type="repo">'
    );
    expect(xml.replace(/\r\n.*type="doi".*/, '')).toBe(fixture('ardracor'));
    expect(readCorpus(xml).dois).toEqual([
      { type: 'doi', value: '10.5281/zenodo.123' },
    ]);
  });

  it('inserts the DOI into the template', () => {
    const xml = setCorpusDoi(fixture('newdracor'), '10.5281/zenodo.123');
    expect(xml).toContain(
      `<idno>new</idno>\n        <idno type="doi">10.5281/zenodo.123</idno>`
    );
  });

  it('replaces an existing DOI', () => {
    const xml = setCorpusDoi(
      header(`      <idno>test</idno>
      <idno type="DOI">10.5281/zenodo.1</idno>`),
      '10.5281/zenodo.2'
    );
    expect(xml).toContain('<idno type="doi">10.5281/zenodo.2</idno>');
    expect(xml).not.toContain('zenodo.1<');
  });

  it('does not replace a DOI outside the publicationStmt', () => {
    const xml = setCorpusDoi(
      header(`      <idno>test</idno>`).replace(
        '</fileDesc>',
        '<sourceDesc><bibl><idno type="doi">10.1000/paper</idno></bibl></sourceDesc></fileDesc>'
      ),
      '10.5281/zenodo.2'
    );
    expect(xml).toContain('<idno type="doi">10.1000/paper</idno>');
    expect(readCorpus(xml).dois).toEqual([
      { type: 'doi', value: '10.5281/zenodo.2' },
    ]);
  });

  it('skips idno elements of other types', () => {
    const xml = setCorpusDoi(
      header(`      <idno type="repo">https://github.com/x/y</idno>
      <idno>test</idno>`),
      '10.5281/zenodo.2'
    );
    expect(xml).toMatch(/<idno>test<\/idno>\n {6}<idno type="doi">/);
  });

  it('fails without a corpus name', () => {
    expect(() => setCorpusDoi(header(''), '10.5281/zenodo.2')).toThrow(
      /No idno/
    );
  });
});

describe('setCorpusLicence', () => {
  const url = 'https://creativecommons.org/publicdomain/zero/1.0/';

  it('only replaces the target of an existing licence', () => {
    const before = fixture('ardracor');
    const xml = setCorpusLicence(before, url, 'CC0 1.0');
    expect(xml).toBe(
      before.replace(
        'https://creativecommons.org/share-your-work/public-domain/cc0/',
        url
      )
    );
    expect(readCorpus(xml).licence).toEqual({ target: url, text: 'CC0' });
  });

  it('only changes a self-closing licence', () => {
    const xml = setCorpusLicence(
      header(`      <idno>test</idno>
      <availability><licence target="http://creativecommons.org/publicdomain/zero/1.0/"/><p>Note</p><licence target="https://example.org/">Other</licence></availability>`),
      url,
      'CC0 1.0'
    );
    expect(xml).toContain(
      `<availability><licence target="${url}"/><p>Note</p><licence target="https://example.org/">Other</licence></availability>`
    );
  });

  it('ignores tags in comments', () => {
    const xml = setCorpusLicence(
      header(`      <idno>test</idno>
      <!-- <availability><licence target="https://example.org/">X</licence></availability> -->`),
      url,
      'CC0 1.0'
    );
    expect(xml).toContain(
      `      <!-- <availability><licence target="https://example.org/">X</licence></availability> -->
      <availability>
        <licence target="${url}">CC0 1.0</licence>
      </availability>`
    );
    expect(readCorpus(xml).licence).toEqual({ target: url, text: 'CC0 1.0' });
  });

  it('adds a target to a licence without one', () => {
    const xml = setCorpusLicence(
      header(`      <idno>test</idno>
      <availability><licence xml:lang="en">CC0</licence></availability>`),
      url,
      'CC0 1.0'
    );
    expect(xml).toContain(
      `<licence xml:lang="en" target="${url}">CC0</licence>`
    );
  });

  it.each(['<availability status="free" />', '<availability/>'])(
    'expands a self-closing %s',
    (availability) => {
      const xml = setCorpusLicence(
        header(`      <idno>test</idno>\n      ${availability}`),
        url,
        'CC0 1.0'
      );
      expect(readCorpus(xml).licence?.target).toBe(url);
      expect(xml.match(/<availability/g)).toHaveLength(1);
      expect(xml).toContain(
        `\n        <licence target="${url}">CC0 1.0</licence>\n      </availability>`
      );
    }
  );

  it('does not need a corpus name to indent the licence', () => {
    const xml = setCorpusLicence(
      header(`      <publisher>DraCor</publisher>`),
      url,
      'CC0 1.0'
    );
    expect(xml).toContain(
      `      <availability>\n        <licence target="${url}">CC0 1.0</licence>\n      </availability>\n    </publicationStmt>`
    );
  });

  it('adds the licence to an existing availability', () => {
    const xml = setCorpusLicence(
      header(`      <idno>test</idno>
      <availability status="free">
        <p>Free.</p>
      </availability>`),
      url,
      'CC0 1.0'
    );
    expect(xml).toContain(
      `<availability status="free">\n        <licence target="${url}">CC0 1.0</licence>\n        <p>Free.</p>`
    );
  });

  it('adds an availability with the indentation of the file', () => {
    const xml = setCorpusLicence(fixture('caldracor'), url, 'CC0 1.0');
    expect(xml).toContain(
      '<idno type="repo">https://github.com/dracor-org/caldracor</idno>\n' +
        '        <availability>\n' +
        `          <licence target="${url}">CC0 1.0</licence>\n` +
        '        </availability>\n' +
        '      </publicationStmt>'
    );
    expect(readCorpus(xml).licence?.target).toBe(url);
  });
});

describe('licenceToSpdx', () => {
  it.each([
    [
      'https://creativecommons.org/share-your-work/public-domain/cc0/',
      'CC0-1.0',
    ],
    ['https://creativecommons.org/publicdomain/zero/1.0/', 'CC0-1.0'],
    ['https://creativecommons.org/public-domain/cc0/', 'CC0-1.0'],
    ['https://creativecommons.org/licenses/by/4.0/', 'CC-BY-4.0'],
    ['https://creativecommons.org/licenses/by-sa/4.0/deed.de', 'CC-BY-SA-4.0'],
    ['https://example.org/licence', null],
    [null, null],
  ])('maps %s to %s', (url, spdx) => {
    expect(licenceToSpdx(url)).toBe(spdx);
  });
});
