/**
 * Unit tests for the action's main functionality, src/main.ts
 *
 * The action works on the files in the current directory, so each test runs
 * in a temporary copy of the ArDraCor fixture.
 */
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join, resolve } from 'path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as core from '../__fixtures__/core.js';
import * as exec from '../__fixtures__/exec.js';
import * as github from '../__fixtures__/github.js';

vi.mock('@actions/core', () => core);
vi.mock('@actions/exec', () => exec);
vi.mock('@actions/github', () => github);

const { run } = await import('../src/main.js');

const FIXTURE = resolve('__fixtures__/corpora/ardracor');
const CONCEPT_DOI = '10.5281/zenodo.123';
const RELEASE_URL = 'https://github.com/dracor-org/ardracor/releases/x';

const cwd = process.cwd();
let dir: string;

function setInputs(inputs: Record<string, string>) {
  core.getInput.mockImplementation(
    (name: string) => ({ 'github-token': 'token', ...inputs })[name] ?? ''
  );
}

function setTags(...tags: string[]) {
  github.repos.listTags.mockResolvedValue({
    data: tags.map((name) => ({ name })),
  });
}

const read = (file: string) => readFileSync(join(dir, file), 'utf-8');
const summary = () => core.summary.addRaw.mock.calls[0]?.[0] as string;
const committed = () =>
  exec.exec.mock.calls.some(
    ([cmd, args]) => cmd === 'git' && args?.[0] === 'commit'
  );

describe('main.ts', () => {
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'release-'));
    cpSync(FIXTURE, dir, { recursive: true });
    process.chdir(dir);

    setInputs({});
    setTags();
    github.context.ref = 'refs/heads/main';
    github.repos.listReleases.mockResolvedValue({ data: [] });
    github.repos.getBranch.mockResolvedValue({
      data: { commit: { sha: 'abc123' } },
    });
    github.repos.generateReleaseNotes.mockResolvedValue({
      data: { body: '## What changed' },
    });
    github.repos.createRelease.mockResolvedValue({
      data: { html_url: RELEASE_URL },
    });
    github.repos.updateRelease.mockResolvedValue({
      data: { html_url: RELEASE_URL },
    });
    // git diff --cached --quiet exits with 1 if there are staged changes
    exec.exec.mockImplementation(async (_cmd, args) =>
      args?.[0] === 'diff' ? 1 : 0
    );
    exec.getExecOutput.mockResolvedValue({
      exitCode: 0,
      stdout: 'def456\n',
      stderr: '',
    });
    core.summary.addRaw.mockReturnValue(core.summary);
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => Response.json({ conceptdoi: CONCEPT_DOI }))
    );
  });

  afterEach(() => {
    process.chdir(cwd);
    rmSync(dir, { recursive: true, force: true });
    vi.unstubAllGlobals();
    vi.resetAllMocks();
  });

  it('prepares the first release candidate', async () => {
    await run();

    expect(core.setFailed).not.toHaveBeenCalled();
    expect(read('CITATION.cff')).toMatch(/\nversion: '1.0.0-rc.1'\n/);
    expect(committed()).toBe(true);
    expect(exec.exec).toHaveBeenCalledWith('git', [
      'push',
      'origin',
      'HEAD:refs/heads/main',
    ]);
    expect(github.repos.createRelease).toHaveBeenCalledWith(
      expect.objectContaining({
        tag_name: '1.0.0-rc.1',
        target_commitish: 'def456',
        draft: true,
        prerelease: true,
        body: expect.stringContaining('## What changed'),
      })
    );
    expect(core.setOutput).toHaveBeenCalledWith('release-url', RELEASE_URL);
    expect(summary()).toMatch(/Cite all versions/);
  });

  it('requires the concept DOI after the release candidate', async () => {
    setTags('1.0.0-rc.1');
    const before = read('CITATION.cff');

    await run();

    expect(core.setFailed).toHaveBeenCalledWith(
      expect.stringMatching(/1.0.0 is not ready/)
    );
    expect(summary()).toMatch(/No concept DOI/);
    expect(read('CITATION.cff')).toBe(before);
    expect(committed()).toBe(false);
    expect(github.repos.createRelease).not.toHaveBeenCalled();
  });

  it('adds the concept DOI for the first stable release', async () => {
    setTags('1.0.0-rc.1');
    setInputs({ 'concept-doi': `https://doi.org/${CONCEPT_DOI}` });

    await run();

    expect(core.setFailed).not.toHaveBeenCalled();
    expect(read('corpus.xml')).toContain(
      `<idno type="doi">${CONCEPT_DOI}</idno>`
    );
    expect(read('CITATION.cff')).toContain(`value: '${CONCEPT_DOI}'`);
    expect(github.repos.generateReleaseNotes).toHaveBeenCalledWith(
      expect.objectContaining({ previous_tag_name: '1.0.0-rc.1' })
    );
    expect(github.repos.createRelease).toHaveBeenCalledWith(
      expect.objectContaining({ tag_name: '1.0.0', prerelease: false })
    );
  });

  it('only reports planned changes in a dry run', async () => {
    setTags('v1.0.0');
    setInputs({ 'dry-run': 'true', bump: 'patch' });
    const before = read('CITATION.cff');

    await run();

    expect(core.setFailed).not.toHaveBeenCalled();
    expect(core.setOutput).toHaveBeenCalledWith('version', '1.0.1');
    expect(read('CITATION.cff')).toBe(before);
    expect(exec.exec).not.toHaveBeenCalled();
    expect(github.repos.createRelease).not.toHaveBeenCalled();
    expect(summary()).toMatch(/Planned changes/);
  });

  it('updates an existing draft', async () => {
    setTags('1.0.0');
    github.repos.listReleases.mockResolvedValue({
      data: [{ id: 42, draft: true, tag_name: '1.1.0' }],
    });

    await run();

    expect(github.repos.createRelease).not.toHaveBeenCalled();
    expect(github.repos.updateRelease).toHaveBeenCalledWith(
      expect.objectContaining({ release_id: 42, tag_name: '1.1.0' })
    );
  });

  it('does not commit if the files are up to date', async () => {
    exec.exec.mockResolvedValue(0);

    await run();

    expect(committed()).toBe(false);
    expect(github.repos.createRelease).toHaveBeenCalled();
  });

  it('creates a missing CITATION.cff from corpus.xml', async () => {
    rmSync(join(dir, 'CITATION.cff'));
    writeFileSync(
      join(dir, 'corpus.xml'),
      read('corpus.xml').replace(
        '</titleStmt>',
        '  <editor>Ulrike Henny-Krahmer</editor>\r\n      </titleStmt>'
      )
    );

    await run();

    expect(core.setFailed).not.toHaveBeenCalled();
    const cff = read('CITATION.cff');
    expect(cff).toMatch(/family-names: 'Henny-Krahmer'/);
    expect(cff).toMatch(/\nversion: '1.0.0-rc.1'\n/);
    expect(exec.exec).toHaveBeenCalledWith(
      'git',
      expect.arrayContaining(['add', 'CITATION.cff'])
    );
    expect(summary()).toMatch(/CITATION.cff: created from corpus.xml/);
    expect(summary()).toMatch(/Check the CITATION.cff created/);
  });

  it('fails if CITATION.cff cannot be created', async () => {
    rmSync(join(dir, 'CITATION.cff'));

    await run();

    expect(core.setFailed).toHaveBeenCalled();
    expect(summary()).toMatch(/cannot be created from corpus.xml: no <editor>/);
    expect(summary()).not.toMatch(/Copy it from/);
    expect(committed()).toBe(false);
  });

  it('adds a missing licence', async () => {
    setInputs({ license: 'CC-BY-4.0' });
    const write = (file: string, text: string) =>
      writeFileSync(join(dir, file), text);
    write(
      'corpus.xml',
      read('corpus.xml').replace(/<availability>[\s\S]*<\/availability>/, '')
    );
    write('CITATION.cff', read('CITATION.cff').replace(/^license:.*\n/m, ''));

    await run();

    expect(core.setFailed).not.toHaveBeenCalled();
    expect(read('LICENSE')).toMatch(/^Attribution 4.0 International/m);
    expect(read('corpus.xml')).toContain(
      '<licence target="https://creativecommons.org/licenses/by/4.0/">CC BY 4.0</licence>'
    );
    expect(read('CITATION.cff')).toMatch(/\nlicense: 'CC-BY-4.0'\n/);
    expect(exec.exec).toHaveBeenCalledWith(
      'git',
      expect.arrayContaining(['add', 'LICENSE', 'corpus.xml'])
    );
    expect(summary()).toMatch(/LICENSE: legal code of CC BY 4.0/);
  });

  it('only reports the licence changes in a dry run', async () => {
    // ArDraCor has CC0 with an outdated URL and no LICENSE file
    setInputs({ license: 'CC0-1.0', 'dry-run': 'true' });
    const before = read('corpus.xml');

    await run();

    expect(core.setFailed).not.toHaveBeenCalled();
    expect(read('corpus.xml')).toBe(before);
    expect(summary()).toMatch(
      /corpus.xml: licence CC0 1.0 \(https:\/\/creativecommons.org\/publicdomain\/zero\/1.0\/\)/
    );
    expect(summary()).toMatch(/LICENSE: legal code of CC0 1.0/);
  });

  it('does not change an existing licence', async () => {
    setInputs({ license: 'CC-BY-4.0' });
    const before = read('corpus.xml');

    await run();

    expect(core.setFailed).toHaveBeenCalled();
    expect(summary()).toMatch(/corpus.xml already declares CC0-1.0/);
    expect(read('corpus.xml')).toBe(before);
    expect(committed()).toBe(false);
  });

  it('fails on an invalid license', async () => {
    setInputs({ license: 'GPL-3.0' });
    await run();
    expect(core.setFailed).toHaveBeenCalledWith(
      expect.stringMatching(/Invalid license "GPL-3.0", use one of CC0-1.0/)
    );
  });

  it('rejects a version that skips versions', async () => {
    setTags('1.0.0');
    setInputs({ version: '1.5.0' });

    await run();

    expect(core.setFailed).toHaveBeenCalled();
    expect(summary()).toMatch(/skips versions/);
  });

  it('only releases from the head of the default branch', async () => {
    github.context.ref = 'refs/heads/feature';
    await run();
    expect(summary()).toMatch(/must be made from the main branch/);

    vi.clearAllMocks();
    core.summary.addRaw.mockReturnValue(core.summary);
    github.context.ref = 'refs/heads/main';
    github.repos.getBranch.mockResolvedValue({
      data: { commit: { sha: 'other' } },
    });
    await run();
    expect(summary()).toMatch(/main has changed/);
  });

  it('fails on an invalid bump', async () => {
    setInputs({ bump: 'huge' });
    await run();
    expect(core.setFailed).toHaveBeenCalledWith(
      expect.stringMatching(/Invalid bump "huge"/)
    );
  });
});
