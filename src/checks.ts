import { CitationInfo, validateCitation } from './citation.js';
import { CorpusInfo, licenceToSpdx } from './corpus.js';
import { checkConceptDoi, normalizeDoi } from './doi.js';
import {
  addLicenceHint,
  licenceElement,
  LicenseFile,
  LICENSES,
  licenseOfText,
} from './license.js';
import { ZenodoInfo } from './zenodo.js';

export interface CheckResult {
  errors: string[];
  warnings: string[];
  // the concept DOI to write into the files, if any
  doi: string | null;
}

export interface CheckOptions {
  // owner/name of the GitHub repository
  repository: string;
  // the concept DOI given as input
  doiInput: string;
  // the release is the first stable one after a release candidate
  requireDoi: boolean;
  prerelease: boolean;
  // a missing CITATION.cff has already been reported as error
  citationMissingReported?: boolean;
  // the licence file of the repository, including one about to be added
  licenseFile?: LicenseFile | null;
  // the license input was given; if corpus.xml still has no licence,
  // checkLicenseInput has already reported why
  licenseInput?: boolean;
  fetchFn?: typeof fetch;
}

/**
 * Normalize a repository URL to "github.com/owner/name" for comparison.
 */
export function normalizeRepoUrl(url: string): string {
  return url
    .trim()
    .toLowerCase()
    .replace(/^(https?:\/\/|git@)/, '')
    .replace(/^github\.com:/, 'github.com/')
    .replace(/[#?].*$/, '')
    .replace(/\/+$/, '')
    .replace(/\.git$/, '');
}

/**
 * Get the primary language subtag of a BCP 47 tag or an ISO 639 code for
 * comparison. Intl maps three-letter codes to the two-letter ones where these
 * exist, so "deu", "ger" and "de-AT" all give "de".
 */
export function primaryLanguage(tag: string): string {
  try {
    return new Intl.Locale(tag.trim()).language;
  } catch {
    return tag.trim().toLowerCase();
  }
}

function sameText(a: string, b: string): boolean {
  const norm = (s: string) => s.replace(/\s+/g, ' ').trim().toLowerCase();
  return norm(a).includes(norm(b));
}

/**
 * Check corpus.xml, CITATION.cff and .zenodo.json for consistency with each
 * other, the repository and the release. Errors block the release, warnings
 * are only reported.
 */
export async function checkMetadata(
  corpus: CorpusInfo,
  citation: CitationInfo | null,
  zenodo: ZenodoInfo | null,
  options: CheckOptions
): Promise<CheckResult> {
  const errors: string[] = [];
  const warnings: string[] = [];
  const repoUrl = `github.com/${options.repository.toLowerCase()}`;
  const repoName = options.repository.split('/')[1];

  // corpus.xml

  if (corpus.root !== 'teiHeader') {
    warnings.push(
      `corpus.xml: the root element <${corpus.root}> is deprecated, use ` +
        `<teiHeader> instead (see dracor-schema migrations/006-corpus-xml.xsl).`
    );
  }
  if (!corpus.name) {
    errors.push('corpus.xml: no corpus name (<idno> in <publicationStmt>).');
  } else if (repoName.toLowerCase() !== `${corpus.name}dracor`) {
    warnings.push(
      `corpus.xml: the corpus name "${corpus.name}" does not match the ` +
        `repository name "${repoName}" (expected "${corpus.name}dracor").`
    );
  }
  if (!corpus.title) {
    warnings.push('corpus.xml: no <title> in <titleStmt>.');
  }
  if (!corpus.repo) {
    warnings.push('corpus.xml: no repository URL (<ref type="repo">).');
  } else if (normalizeRepoUrl(corpus.repo) !== repoUrl) {
    errors.push(
      `corpus.xml: the repository URL ${corpus.repo} does not match ` +
        `https://${repoUrl}.`
    );
  }
  for (const p of corpus.placeholders) {
    errors.push(
      `corpus.xml: template placeholder "${p}" has not been replaced.`
    );
  }

  // DOI

  let corpusDoi: string | null = null;
  if (corpus.dois.length > 1) {
    errors.push('corpus.xml: more than one DOI <idno>.');
  }
  for (const { type, value } of corpus.dois) {
    if (type !== 'doi') {
      warnings.push(`corpus.xml: use type="doi" instead of type="${type}".`);
    }
    const doi = normalizeDoi(value);
    if (!doi) {
      errors.push(`corpus.xml: "${value}" is not a valid DOI.`);
    } else if (doi !== value) {
      errors.push(
        `corpus.xml: write the DOI without resolver or prefix: ${doi}`
      );
    } else {
      corpusDoi ??= doi;
    }
  }

  let inputDoi: string | null = null;
  if (options.doiInput.trim()) {
    inputDoi = normalizeDoi(options.doiInput);
    if (!inputDoi) {
      errors.push(`concept-doi: "${options.doiInput}" is not a valid DOI.`);
    } else if (
      corpusDoi &&
      corpusDoi.toLowerCase() !== inputDoi.toLowerCase()
    ) {
      inputDoi = null;
      errors.push(
        `concept-doi: corpus.xml already has the DOI ${corpusDoi}. The ` +
          `concept DOI of a corpus does not change.`
      );
    } else {
      const check = await checkConceptDoi(inputDoi, options.fetchFn);
      if (check.ok === false) {
        errors.push(
          `concept-doi: ${inputDoi} is the DOI of a single version. Use the ` +
            `concept DOI that covers all versions: ${check.conceptDoi}`
        );
      } else if (check.ok === null && /zenodo/i.test(inputDoi)) {
        warnings.push(
          `concept-doi: could not verify ${inputDoi} with Zenodo ` +
            `(${check.reason}). Make sure it is the concept DOI.`
        );
      }
    }
  }

  const doi = inputDoi ?? corpusDoi;
  const cffZenodoDois = (citation?.dois ?? []).filter((d) =>
    /^10\.5281\/zenodo\./i.test(d)
  );
  if (!doi && !options.prerelease) {
    const hint = cffZenodoDois.length
      ? ` CITATION.cff has ${cffZenodoDois.join(', ')}; if that is the ` +
        `concept DOI, run the release again with it as concept-doi.`
      : ' Get the concept DOI ("Cite all versions") from the Zenodo record ' +
        'of the previous release and run the release again with it as ' +
        'concept-doi.';
    (options.requireDoi ? errors : warnings).push(
      `No concept DOI in corpus.xml.${hint}`
    );
  }

  // LICENSE

  const corpusSpdx = licenceToSpdx(corpus.licence?.target ?? null);
  const noLicence = !corpus.licence?.target;
  let noLicenceReported = false;
  if (options.licenseFile) {
    const { name, text } = options.licenseFile;
    const fileSpdx = licenseOfText(text);
    if (fileSpdx && corpusSpdx && fileSpdx !== corpusSpdx) {
      errors.push(
        `${name} is the legal code of ${fileSpdx}, but corpus.xml declares ` +
          `${corpusSpdx}.`
      );
    } else if (!fileSpdx && corpusSpdx) {
      // only a clearly different licence is an error, the file may be a
      // notice or a format whose heading is not recognised
      warnings.push(
        `${name} could not be recognised as the legal code of ` +
          `${corpusSpdx} declared in corpus.xml. Check that it is.` +
          (corpusSpdx in LICENSES
            ? ` To use the standard text, delete it and run the release ` +
              `with license: ${corpusSpdx}.`
            : '')
      );
    } else if (fileSpdx && noLicence) {
      noLicenceReported = true;
      errors.push(
        `${name} is the legal code of ${fileSpdx}, but corpus.xml declares ` +
          `no licence. ` +
          (fileSpdx in LICENSES
            ? `Run the release with license: ${fileSpdx}.`
            : `Add ${licenceElement(fileSpdx) ?? 'a <licence>'} to the ` +
              `<availability> in the <publicationStmt> of corpus.xml.`)
      );
    }
  }
  // otherwise a release could reach Zenodo without a licence; createCitation
  // also needs one, so it has already reported a missing licence
  if (
    noLicence &&
    !noLicenceReported &&
    !options.licenseInput &&
    !options.citationMissingReported
  ) {
    errors.push(`corpus.xml declares no licence. ${addLicenceHint()}`);
  }

  // CITATION.cff

  if (!citation) {
    if (!options.citationMissingReported) {
      errors.push(
        'CITATION.cff is missing. Copy it from ' +
          'https://github.com/dracor-org/newdracor and adjust it.'
      );
    }
  } else {
    const cffVersion = citation.data['cff-version'];
    if (cffVersion !== '1.2.0') {
      warnings.push(
        `CITATION.cff: cff-version ${String(cffVersion)} is not supported, ` +
          `skipping schema validation.`
      );
    } else {
      for (const e of validateCitation(citation.data)) {
        errors.push(`CITATION.cff: ${e}`);
      }
    }
    for (const p of citation.placeholders) {
      errors.push(
        `CITATION.cff: template placeholder "${p}" has not been replaced.`
      );
    }
    if (doi) {
      for (const d of cffZenodoDois) {
        if (d.toLowerCase() !== doi.toLowerCase()) {
          errors.push(
            `CITATION.cff: the DOI ${d} differs from the concept DOI ${doi}.`
          );
        }
      }
    }
    for (const url of citation.urls) {
      if (/github\.com/i.test(url) && normalizeRepoUrl(url) !== repoUrl) {
        errors.push(
          `CITATION.cff: ${url} does not match the repository https://${repoUrl}.`
        );
      }
      const m = url.match(/^https?:\/\/(?:www\.)?dracor\.org\/([^/?#]+)/i);
      if (m && corpus.name && m[1] !== corpus.name) {
        warnings.push(
          `CITATION.cff: ${url} does not point to the corpus "${corpus.name}".`
        );
      }
    }
    if (!corpusSpdx) {
      if (!noLicence) {
        warnings.push(
          `corpus.xml: the licence ${corpus.licence?.target} is not ` +
            `recognised, skipping the licence comparison.`
        );
      }
    } else if (
      citation.licenses.length &&
      !citation.licenses.some(
        (l) => l.toLowerCase() === corpusSpdx.toLowerCase()
      )
    ) {
      errors.push(
        `CITATION.cff: license ${citation.licenses.join(', ')} does not ` +
          `match the licence in corpus.xml (${corpusSpdx}).`
      );
    }
    if (
      corpus.title &&
      citation.title &&
      !sameText(citation.title, corpus.title)
    ) {
      warnings.push(
        `CITATION.cff: the title "${citation.title}" does not contain the ` +
          `corpus title "${corpus.title}".`
      );
    }
  }

  // .zenodo.json

  if (zenodo) {
    warnings.push(
      'Zenodo uses .zenodo.json instead of CITATION.cff. Consider removing ' +
        'it unless you need fields that CITATION.cff cannot express.'
    );
    if (zenodo.doi) {
      errors.push(
        '.zenodo.json: remove "doi". Zenodo assigns a new DOI to each release.'
      );
    }
    const spdx = licenceToSpdx(corpus.licence?.target ?? null);
    if (
      spdx &&
      zenodo.license &&
      zenodo.license.toLowerCase() !== spdx.toLowerCase()
    ) {
      errors.push(
        `.zenodo.json: license ${zenodo.license} does not match the licence ` +
          `in corpus.xml (${spdx}).`
      );
    }
    const lang = zenodo.language ? primaryLanguage(zenodo.language) : null;
    if (
      lang &&
      corpus.languages.length &&
      !corpus.languages.some((l) => primaryLanguage(l) === lang)
    ) {
      errors.push(
        `.zenodo.json: language ${zenodo.language} does not match the ` +
          `language in corpus.xml (${corpus.languages.join(', ')}).`
      );
    }
    if (corpus.title && zenodo.title && !sameText(zenodo.title, corpus.title)) {
      warnings.push(
        `.zenodo.json: the title "${zenodo.title}" does not contain the ` +
          `corpus title "${corpus.title}".`
      );
    }
  }

  return { errors, warnings, doi };
}
