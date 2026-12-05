import * as core from '@actions/core';
import { exec, getExecOutput } from '@actions/exec';
import * as github from '@actions/github';
import { existsSync, readFileSync, writeFileSync } from 'fs';
import { checkMetadata } from './checks.js';
import {
  CitationInfo,
  createCitation,
  readCitation,
  updateCitation,
} from './citation.js';
import { readCorpus, setCorpusDoi, setCorpusLicence } from './corpus.js';
import {
  checkLicenseInput,
  findLicenseFile,
  LICENSES,
  licenseText,
} from './license.js';
import { formatSummary, SummaryData } from './summary.js';
import {
  Bump,
  checkVersion,
  isPrerelease,
  latestVersion,
  nextVersion,
  parseTag,
} from './version.js';
import { readZenodo, updateZenodo, ZenodoInfo } from './zenodo.js';

const CORPUS = 'corpus.xml';
const CITATION = 'CITATION.cff';
const ZENODO = '.zenodo.json';
const LICENSE = 'LICENSE';

const BUMPS = ['auto', 'patch', 'minor', 'major'];

function getInputs() {
  const bump = core.getInput('bump') || 'auto';
  if (!BUMPS.includes(bump)) {
    throw new Error(`Invalid bump "${bump}", use one of ${BUMPS.join(', ')}`);
  }
  // "none" lets a workflow offer the licences as a choice
  const license = core
    .getInput('license')
    .trim()
    .replace(/^none$/i, '');
  if (license && !(license in LICENSES)) {
    throw new Error(
      `Invalid license "${license}", use one of ` +
        `${Object.keys(LICENSES).join(', ')}`
    );
  }
  return {
    version: core.getInput('version').trim(),
    bump: bump as Bump,
    doi: core.getInput('concept-doi'),
    license,
    dryRun: /^(true|yes|1)$/i.test(core.getInput('dry-run')),
    token: core.getInput('github-token', { required: true }),
  };
}

function read(file: string): string | null {
  return existsSync(file) ? readFileSync(file, 'utf-8') : null;
}

// read a file with the given parser, recording a parse error as check error
function parseFile<T>(
  text: string | null,
  parse: (s: string) => T,
  errors: string[]
): T | null {
  if (text === null) return null;
  try {
    return parse(text);
  } catch (e) {
    errors.push((e as Error).message);
    return null;
  }
}

async function writeSummary(data: SummaryData) {
  await core.summary.addRaw(formatSummary(data)).write();
}

/**
 * The main function for the action.
 */
export async function run(): Promise<void> {
  try {
    const inputs = getInputs();
    const octokit = github.getOctokit(inputs.token);
    const { owner, repo } = github.context.repo;
    const repository = `${owner}/${repo}`;
    const branch = github.context.payload.repository?.default_branch ?? 'main';

    const errors: string[] = [];
    const warnings: string[] = [];

    // determine version

    const tags = (
      await octokit.paginate(octokit.rest.repos.listTags, {
        owner,
        repo,
        per_page: 100,
      })
    ).map((t) => t.name);
    const latest = latestVersion(tags);
    const latestTag = tags.find((t) => parseTag(t) === latest);
    core.info(`Latest release: ${latest ?? 'none'}`);

    let version: string;
    if (inputs.version) {
      version = inputs.version;
      errors.push(...checkVersion(version, tags));
    } else {
      if (!latest && inputs.bump !== 'auto') {
        warnings.push(
          `Ignoring bump "${inputs.bump}" for the first release, which is ` +
            `always a release candidate.`
        );
      }
      version = nextVersion(latest, inputs.bump);
    }
    const prerelease = isPrerelease(version);
    core.info(`Version: ${version}`);

    // check that we are releasing the current head of the default branch

    if (github.context.ref !== `refs/heads/${branch}`) {
      errors.push(
        `Releases must be made from the ${branch} branch, not ` +
          `${github.context.ref}.`
      );
    } else {
      const { data } = await octokit.rest.repos.getBranch({
        owner,
        repo,
        branch,
      });
      if (data.commit.sha !== github.context.sha) {
        errors.push(
          `${branch} has changed since the workflow was started. Run it again.`
        );
      }
    }

    // check metadata

    const corpusOriginal = read(CORPUS);
    let citationText = read(CITATION);
    const zenodoText = read(ZENODO);
    if (corpusOriginal === null) {
      throw new Error(`${CORPUS} not found`);
    }
    let corpusText = corpusOriginal;
    let corpus = readCorpus(corpusText);
    let citation = parseFile<CitationInfo>(citationText, readCitation, errors);
    const zenodo = parseFile<ZenodoInfo>(zenodoText, readZenodo, errors);
    let licenseFile = findLicenseFile();
    const changes: string[] = [];

    // add a missing licence; the checks below then see the result
    const license = inputs.license ? LICENSES[inputs.license] : null;
    let licenseAdded = false;
    if (license) {
      const licenseErrors = checkLicenseInput(
        inputs.license,
        corpus,
        citation,
        zenodo,
        licenseFile
      );
      errors.push(...licenseErrors);
      if (!licenseErrors.length) {
        if (corpus.licence?.target !== license.url) {
          corpusText = setCorpusLicence(corpusText, license.url, license.label);
          corpus = readCorpus(corpusText);
          changes.push(`${CORPUS}: licence ${license.label} (${license.url})`);
        }
        if (!licenseFile) {
          licenseFile = { name: LICENSE, text: licenseText(inputs.license) };
          licenseAdded = true;
          changes.push(`${LICENSE}: legal code of ${license.label}`);
        }
      }
    }

    // create CITATION.cff from corpus.xml if there is none, so that it goes
    // through the same checks as an existing one
    const citationCreated = citationText === null;
    if (citationCreated) {
      const created = createCitation(corpus, repository);
      errors.push(...created.errors);
      warnings.push(...created.warnings);
      citationText = created.text;
      citation = parseFile<CitationInfo>(citationText, readCitation, errors);
    }

    const result = await checkMetadata(corpus, citation, zenodo, {
      repository,
      doiInput: inputs.doi,
      requireDoi: !prerelease && latest !== null && isPrerelease(latest),
      prerelease,
      // createCitation has already reported why it could not create the file
      citationMissingReported: citationCreated,
      licenseFile,
      licenseInput: license !== null,
    });
    errors.push(...result.errors);
    warnings.push(...result.warnings);

    const summary: SummaryData = {
      version,
      latest,
      prerelease,
      dryRun: inputs.dryRun,
      errors,
      warnings,
      changes,
      doi: result.doi,
      citationCreated,
    };
    warnings.forEach((w) => core.warning(w));
    if (errors.length) {
      errors.forEach((e) => core.error(e));
      await writeSummary(summary);
      core.setFailed(`Release ${version} is not ready, see the job summary.`);
      return;
    }

    // update files

    const date = new Date().toISOString().slice(0, 10);
    const doi = result.doi ?? undefined;
    const files = new Map<string, string>();

    if (citationText !== null) {
      files.set(
        CITATION,
        updateCitation(citationText, {
          version,
          date,
          doi,
          license: inputs.license || undefined,
        })
      );
      summary.changes.push(
        `${CITATION}: ` +
          (citationCreated ? `created from ${CORPUS}, ` : '') +
          `version ${version}, date-released ${date}` +
          (doi &&
          !citation?.dois.some((d) => d.toLowerCase() === doi.toLowerCase())
            ? `, DOI ${doi}`
            : '') +
          (license && !citation?.licenses.length
            ? `, license ${inputs.license}`
            : '')
      );
    }
    if (
      doi &&
      !corpus.dois.some((d) => d.value.toLowerCase() === doi.toLowerCase())
    ) {
      corpusText = setCorpusDoi(corpusText, doi);
      summary.changes.push(`${CORPUS}: concept DOI ${doi}`);
    }
    if (corpusText !== corpusOriginal) {
      files.set(CORPUS, corpusText);
    }
    if (zenodoText !== null) {
      files.set(
        ZENODO,
        updateZenodo(zenodoText, { version, date, license: license?.zenodo })
      );
      summary.changes.push(
        `${ZENODO}: version ${version}, publication_date ${date}` +
          // the same condition as in updateZenodo
          (license && !zenodo?.data.license
            ? `, license ${license.zenodo}`
            : '')
      );
    }
    if (licenseAdded && licenseFile) {
      files.set(LICENSE, licenseFile.text);
    }

    core.setOutput('version', version);
    core.setOutput('prerelease', String(prerelease));

    if (inputs.dryRun) {
      await writeSummary(summary);
      return;
    }

    // commit and push

    for (const [file, content] of files) {
      writeFileSync(file, content);
    }
    await exec('git', ['config', 'user.name', 'github-actions[bot]']);
    await exec('git', [
      'config',
      'user.email',
      '41898282+github-actions[bot]@users.noreply.github.com',
    ]);
    await exec('git', ['add', ...files.keys()]);
    const unchanged = await exec('git', ['diff', '--cached', '--quiet'], {
      ignoreReturnCode: true,
    });
    if (unchanged === 0) {
      core.info('Files are already up to date, nothing to commit.');
    } else {
      await exec('git', ['commit', '-m', `Release ${version}`]);
      await exec('git', ['push', 'origin', `HEAD:refs/heads/${branch}`]);
    }
    const sha = (
      await getExecOutput('git', ['rev-parse', 'HEAD'])
    ).stdout.trim();
    core.setOutput('commit', sha);

    // create or update the draft release

    const notes = await octokit.rest.repos.generateReleaseNotes({
      owner,
      repo,
      tag_name: version,
      target_commitish: sha,
      ...(latestTag ? { previous_tag_name: latestTag } : {}),
    });
    const intro = prerelease
      ? 'Release candidate for archiving the corpus on Zenodo.'
      : '<!-- Summarise the changes in this release. -->';
    const release = {
      owner,
      repo,
      tag_name: version,
      target_commitish: sha,
      name: version,
      body: `${intro}\n\n${notes.data.body}`,
      draft: true,
      prerelease,
    };

    const drafts = await octokit.paginate(octokit.rest.repos.listReleases, {
      owner,
      repo,
      per_page: 100,
    });
    const existing = drafts.find((r) => r.draft && r.tag_name === version);
    const { data } = existing
      ? await octokit.rest.repos.updateRelease({
          ...release,
          release_id: existing.id,
        })
      : await octokit.rest.repos.createRelease(release);

    summary.releaseUrl = data.html_url;
    core.setOutput('release-url', data.html_url);
    await writeSummary(summary);
  } catch (error) {
    if (error instanceof Error) core.setFailed(error.message);
  }
}
