export interface SummaryData {
  version: string;
  latest: string | null;
  prerelease: boolean;
  dryRun: boolean;
  errors: string[];
  warnings: string[];
  changes: string[];
  doi: string | null;
  // CITATION.cff was created from corpus.xml
  citationCreated?: boolean;
  releaseUrl?: string;
}

const ZENODO_SETTINGS = 'https://zenodo.org/account/settings/github/';

function list(items: string[]): string {
  return items.map((i) => `- ${i}`).join('\n');
}

/**
 * Next steps for the maintainer after the draft release has been created.
 */
export function nextSteps(data: SummaryData): string[] {
  const steps = [
    `Review the [draft release](${data.releaseUrl}) and edit the release notes.`,
  ];
  if (data.citationCreated) {
    steps.push(
      'Check the CITATION.cff created from corpus.xml, especially the names ' +
        'of the authors, and add their affiliations if you like. Changes ' +
        'must be committed before publishing the release; then run the ' +
        'workflow again to update the draft.'
    );
  }
  if (data.prerelease) {
    steps.push(
      `Make sure the repository is switched on in the [Zenodo GitHub ` +
        `settings](${ZENODO_SETTINGS}). This must happen **before** ` +
        `publishing, otherwise Zenodo will not archive the release.`
    );
  }
  steps.push(
    'Publish the release **today**, so that the release date in ' +
      'CITATION.cff is correct.'
  );
  if (data.prerelease) {
    const stable = data.version.replace(/-.*$/, '');
    steps.push(
      'Wait for Zenodo to archive the release, then open its record and ' +
        'copy the concept DOI shown under "Cite all versions".'
    );
    steps.push(
      `Run the Release workflow again with that DOI as \`concept-doi\` to ` +
        `prepare ${stable}. The DOI will be added to corpus.xml and ` +
        `CITATION.cff.`
    );
  } else if (data.doi) {
    steps.push(
      `Check that the new version appears on Zenodo: https://doi.org/${data.doi}`
    );
  }
  return steps;
}

/**
 * Format the job summary as Markdown.
 */
export function formatSummary(data: SummaryData): string {
  const parts: string[] = [];
  const title = data.dryRun
    ? `Release ${data.version} (dry run)`
    : `Release ${data.version}`;
  parts.push(`## ${title}`);
  parts.push(
    data.latest
      ? `Previous release: ${data.latest}`
      : 'This is the first release.'
  );

  if (data.errors.length) {
    parts.push(`### Errors\n\n${list(data.errors)}`);
    parts.push('Fix the errors and run the workflow again.');
  }
  if (data.warnings.length) {
    parts.push(`### Warnings\n\n${list(data.warnings)}`);
  }
  if (data.errors.length) {
    return parts.join('\n\n') + '\n';
  }

  if (data.changes.length) {
    const heading = data.dryRun ? 'Planned changes' : 'Changes';
    parts.push(`### ${heading}\n\n${list(data.changes)}`);
  }
  if (data.dryRun) {
    parts.push('Nothing was committed and no release was created.');
  } else {
    const steps = nextSteps(data)
      .map((s, i) => `${i + 1}. ${s}`)
      .join('\n');
    parts.push(`### Next steps\n\n${steps}`);
    parts.push(
      'If you discard the draft, simply run the workflow again. The ' +
        'version is determined from the published releases only.'
    );
  }
  return parts.join('\n\n') + '\n';
}
