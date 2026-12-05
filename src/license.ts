import { readdirSync, readFileSync } from 'fs';
import { CitationInfo } from './citation.js';
import { CorpusInfo, licenceToSpdx } from './corpus.js';
import { ZenodoInfo } from './zenodo.js';

export interface License {
  // canonical URL used in corpus.xml
  url: string;
  label: string;
  // licence id used by Zenodo
  zenodo: string;
}

/**
 * How to add a missing licence, for the errors about it.
 */
export function addLicenceHint(): string {
  return (
    `Run the release with the license input set to one of ` +
    `${Object.keys(LICENSES).join(', ')}, or add a <licence target="..."> ` +
    `to the <availability> in the <publicationStmt> of corpus.xml.`
  );
}

/**
 * The licences that can be chosen with the `license` input, keyed by SPDX id.
 * Their legal codes are in licenses/ at the root of the repository.
 */
export const LICENSES: Record<string, License> = {
  'CC0-1.0': {
    url: 'https://creativecommons.org/publicdomain/zero/1.0/',
    label: 'CC0 1.0',
    zenodo: 'cc0-1.0',
  },
  'CC-BY-4.0': {
    url: 'https://creativecommons.org/licenses/by/4.0/',
    label: 'CC BY 4.0',
    zenodo: 'cc-by-4.0',
  },
  'CC-BY-SA-4.0': {
    url: 'https://creativecommons.org/licenses/by-sa/4.0/',
    label: 'CC BY-SA 4.0',
    zenodo: 'cc-by-sa-4.0',
  },
  'CC-BY-NC-4.0': {
    url: 'https://creativecommons.org/licenses/by-nc/4.0/',
    label: 'CC BY-NC 4.0',
    zenodo: 'cc-by-nc-4.0',
  },
  'CC-BY-NC-SA-4.0': {
    url: 'https://creativecommons.org/licenses/by-nc-sa/4.0/',
    label: 'CC BY-NC-SA 4.0',
    zenodo: 'cc-by-nc-sa-4.0',
  },
};

export interface LicenseFile {
  name: string;
  text: string;
}

/**
 * Read the legal code of a licence from licenses/. The path is relative to
 * this module, which resolves from both src/ and the bundled dist/index.js.
 */
export function licenseText(id: string): string {
  return readFileSync(
    new URL(`../licenses/${id}.txt`, import.meta.url),
    'utf-8'
  );
}

/**
 * Recognise a Creative Commons legal code by its heading and return the SPDX
 * id, e.g. "Attribution-NonCommercial 3.0 Unported" gives CC-BY-NC-3.0.
 * The heading may be marked up as Markdown. Returns null for any other text.
 */
export function licenseOfText(text: string): string | null {
  const head = text.slice(0, 2000);
  if (/CC0 1\.0 Universal/.test(head)) return 'CC0-1.0';
  const m = head.match(
    /^[\s#*_]*Attribution(-NonCommercial)?(-NoDeriv(?:s|atives))?(-ShareAlike)? (\d\.\d)\b/m
  );
  if (!m) return null;
  return (
    'CC-BY' +
    (m[1] ? '-NC' : '') +
    (m[2] ? '-ND' : '') +
    (m[3] ? '-SA' : '') +
    `-${m[4]}`
  );
}

/**
 * The <licence> element for corpus.xml for an SPDX id, also for Creative
 * Commons licences that cannot be chosen with the `license` input, e.g.
 * CC-BY-NC-3.0. Returns null for other ids.
 */
export function licenceElement(id: string): string | null {
  let url = LICENSES[id]?.url;
  let label = LICENSES[id]?.label;
  const m = id.match(/^CC-(BY(?:-NC)?(?:-ND)?(?:-SA)?)-(\d\.\d)$/);
  if (!url && m) {
    url = `https://creativecommons.org/licenses/${m[1].toLowerCase()}/${m[2]}/`;
    label = `CC ${m[1]} ${m[2]}`;
  }
  return url ? `<licence target="${url}">${label}</licence>` : null;
}

/**
 * Find the licence file of the repository in the given directory.
 */
export function findLicenseFile(dir = '.'): LicenseFile | null {
  const name = readdirSync(dir, { withFileTypes: true })
    .filter(
      (f) => f.isFile() && /^(licen[cs]e|copying)(\.(md|txt))?$/i.test(f.name)
    )
    .map((f) => f.name)
    .sort()[0];
  return name ? { name, text: readFileSync(`${dir}/${name}`, 'utf-8') } : null;
}

/**
 * Check that no file declares a licence other than the one chosen with the
 * `license` input. The input only adds a missing licence, it never changes
 * one. Returns a list of errors.
 */
export function checkLicenseInput(
  id: string,
  corpus: CorpusInfo,
  citation: CitationInfo | null,
  zenodo: ZenodoInfo | null,
  licenseFile: LicenseFile | null
): string[] {
  const errors: string[] = [];
  const differs = (file: string, other: string) =>
    errors.push(
      `license: ${file} already declares ${other}. The license input only ` +
        `adds a missing licence; change an existing one by hand.`
    );

  // a licence without target counts as missing, setCorpusLicence adds it
  if (corpus.licence?.target) {
    const spdx = licenceToSpdx(corpus.licence.target);
    if (spdx !== id) {
      differs('corpus.xml', spdx ?? `the licence ${corpus.licence.target}`);
    }
  }
  for (const l of citation?.licenses ?? []) {
    if (l.toLowerCase() !== id.toLowerCase()) differs('CITATION.cff', l);
  }
  if (
    zenodo?.license &&
    zenodo.license.toLowerCase() !== LICENSES[id].zenodo &&
    zenodo.license.toLowerCase() !== id.toLowerCase()
  ) {
    differs('.zenodo.json', zenodo.license);
  }
  // an unrecognised licence file is left to the check in checkMetadata,
  // which warns about it
  const fileId = licenseFile ? licenseOfText(licenseFile.text) : null;
  if (licenseFile && fileId && fileId !== id) {
    differs(licenseFile.name, fileId);
  }
  return errors;
}
