import { vi } from 'vitest';

type Params = Record<string, unknown>;

export const context = {
  repo: { owner: 'dracor-org', repo: 'ardracor' },
  ref: 'refs/heads/main',
  sha: 'abc123',
  payload: { repository: { default_branch: 'main' } },
};

export const repos = {
  listTags: vi.fn<(p: Params) => Promise<{ data: { name: string }[] }>>(),
  listReleases:
    vi.fn<
      (
        p: Params
      ) => Promise<{ data: { id: number; draft: boolean; tag_name: string }[] }>
    >(),
  getBranch:
    vi.fn<(p: Params) => Promise<{ data: { commit: { sha: string } } }>>(),
  generateReleaseNotes:
    vi.fn<(p: Params) => Promise<{ data: { body: string } }>>(),
  createRelease:
    vi.fn<(p: Params) => Promise<{ data: { html_url: string } }>>(),
  updateRelease:
    vi.fn<(p: Params) => Promise<{ data: { html_url: string } }>>(),
};

export const octokit = {
  paginate: vi.fn(
    async (fn: (p: Params) => Promise<{ data: unknown[] }>, p: Params) =>
      (await fn(p)).data
  ),
  rest: { repos },
};

export const getOctokit = vi.fn(() => octokit);
