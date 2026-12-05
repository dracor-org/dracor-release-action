import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { describe, expect, it } from 'vitest';
import { readCitation } from '../src/citation.js';
import { CorpusInfo } from '../src/corpus.js';
import {
  checkLicenseInput,
  findLicenseFile,
  licenceElement,
  LICENSES,
  licenseOfText,
  licenseText,
} from '../src/license.js';
import { readZenodo } from '../src/zenodo.js';

const corpus = (target?: string) =>
  ({
    licence: target ? { target, text: '' } : null,
  }) as CorpusInfo;

describe('licenseText', () => {
  it.each(Object.keys(LICENSES))('bundles the legal code of %s', (id) => {
    expect(licenseOfText(licenseText(id))).toBe(id);
  });
});

describe('licenseOfText', () => {
  it.each([
    ['Creative Commons Legal Code\n\nCC0 1.0 Universal\n', 'CC0-1.0'],
    [
      'Creative Commons Legal Code\n\nAttribution-NonCommercial 3.0 Unported\n',
      'CC-BY-NC-3.0',
    ],
    [
      'Attribution-NonCommercial-NoDerivatives 4.0 International\n',
      'CC-BY-NC-ND-4.0',
    ],
    ['# Attribution 4.0 International\n', 'CC-BY-4.0'],
    ['**Attribution-ShareAlike 4.0 International**\n', 'CC-BY-SA-4.0'],
    ['                    GNU GENERAL PUBLIC LICENSE\n', null],
    ['MIT License\n', null],
  ])('recognises %j', (text, id) => {
    expect(licenseOfText(text)).toBe(id);
  });
});

describe('licenceElement', () => {
  it.each([
    [
      'CC0-1.0',
      '<licence target="https://creativecommons.org/publicdomain/zero/1.0/">CC0 1.0</licence>',
    ],
    [
      'CC-BY-NC-SA-4.0',
      '<licence target="https://creativecommons.org/licenses/by-nc-sa/4.0/">CC BY-NC-SA 4.0</licence>',
    ],
    [
      'CC-BY-NC-ND-3.0',
      '<licence target="https://creativecommons.org/licenses/by-nc-nd/3.0/">CC BY-NC-ND 3.0</licence>',
    ],
    ['MIT', null],
  ])('gives the element for %s', (id, element) => {
    expect(licenceElement(id)).toBe(element);
  });
});

describe('findLicenseFile', () => {
  it('finds a licence file in any common spelling', () => {
    const dir = mkdtempSync(join(tmpdir(), 'license-'));
    try {
      mkdirSync(join(dir, 'license'));
      expect(findLicenseFile(dir)).toBeNull();
      writeFileSync(join(dir, 'License.md'), 'text');
      expect(findLicenseFile(dir)).toEqual({
        name: 'License.md',
        text: 'text',
      });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('checkLicenseInput', () => {
  const cc0 = 'https://creativecommons.org/share-your-work/public-domain/cc0/';

  it('accepts missing and matching licences', () => {
    expect(checkLicenseInput('CC0-1.0', corpus(), null, null, null)).toEqual(
      []
    );
    expect(
      checkLicenseInput(
        'CC0-1.0',
        corpus(cc0),
        readCitation('license: CC0-1.0'),
        readZenodo('{"license": "cc0-1.0"}'),
        { name: 'LICENSE', text: licenseText('CC0-1.0') }
      )
    ).toEqual([]);
  });

  it('rejects a different licence in any file', () => {
    const errors = checkLicenseInput(
      'CC-BY-4.0',
      corpus(cc0),
      readCitation('license: CC0-1.0'),
      readZenodo('{"license": {"id": "cc0-1.0"}}'),
      { name: 'COPYING', text: licenseText('CC0-1.0') }
    );
    expect(errors).toEqual([
      expect.stringMatching(/corpus.xml already declares CC0-1.0/),
      expect.stringMatching(/CITATION.cff already declares CC0-1.0/),
      expect.stringMatching(/.zenodo.json already declares cc0-1.0/),
      expect.stringMatching(/COPYING already declares CC0-1.0/),
    ]);
  });

  it('accepts a licence without target', () => {
    const info = { licence: { target: null, text: 'CC0' } } as CorpusInfo;
    expect(checkLicenseInput('CC0-1.0', info, null, null, null)).toEqual([]);
  });

  it('leaves an unrecognised licence file to the check', () => {
    expect(
      checkLicenseInput('CC-BY-4.0', corpus(), null, null, {
        name: 'LICENSE',
        text: 'This corpus is licensed under CC BY.',
      })
    ).toEqual([]);
  });

  it('rejects an unrecognised licence URL', () => {
    expect(
      checkLicenseInput(
        'CC0-1.0',
        corpus('https://example.org/licence'),
        null,
        null,
        null
      )
    ).toEqual([
      expect.stringMatching(/the licence https:\/\/example.org\/licence/),
    ]);
  });
});
