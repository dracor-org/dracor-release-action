import semver from 'semver';

export type Bump = 'auto' | 'patch' | 'minor' | 'major';

export const FIRST_VERSION = '1.0.0-rc.1';

// bare SemVer as we write it: no `v` prefix, prereleases only as `-rc.N`
const BARE_VERSION =
  /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(-rc\.[1-9]\d*)?$/;

// tags we accept when reading the history, including a legacy `v` prefix
const TAG_VERSION = /^v?(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)$/;

/**
 * Parse a git tag name as a version. Returns the version without the `v`
 * prefix or null if the tag is not a SemVer version.
 */
export function parseTag(tag: string): string | null {
  const m = tag.match(TAG_VERSION);
  return m && semver.valid(m[1]) ? m[1] : null;
}

/**
 * Get the latest version from a list of tag names, ignoring non-version tags.
 */
export function latestVersion(tags: string[]): string | null {
  const versions = tags
    .map(parseTag)
    .filter((v): v is string => v !== null)
    .sort(semver.rcompare);
  return versions[0] ?? null;
}

export function isPrerelease(version: string): boolean {
  return semver.prerelease(version) !== null;
}

/**
 * Determine the next version automatically.
 *
 * - no previous release: 1.0.0-rc.1
 * - latest is a prerelease X.Y.Z-rc.N: X.Y.Z (unless a bump is requested)
 * - latest is stable: next minor, or patch/major if requested
 */
export function nextVersion(latest: string | null, bump: Bump): string {
  if (!latest) {
    return FIRST_VERSION;
  }
  if (bump === 'auto') {
    return isPrerelease(latest)
      ? `${semver.major(latest)}.${semver.minor(latest)}.${semver.patch(latest)}`
      : (semver.inc(latest, 'minor') as string);
  }
  return semver.inc(latest, bump) as string;
}

/**
 * Check a manually chosen version against the existing tags. Returns a list of
 * problems, which is empty if the version is acceptable.
 *
 * The version must be bare SemVer, must not exist yet, must be greater than
 * the latest version and must directly follow it: from 1.2.0 the next patch
 * (1.2.1), minor (1.3.0) or major (2.0.0) version or a release candidate of
 * one of these is allowed, but not 1.5.0. After a release candidate
 * X.Y.Z-rc.N the next one may be X.Y.Z or X.Y.Z-rc.M (M > N), or a successor
 * of the latest stable version.
 */
export function checkVersion(version: string, tags: string[]): string[] {
  if (!BARE_VERSION.test(version)) {
    return [
      `"${version}" is not a valid version. Use bare SemVer without a "v" ` +
        `prefix, like 1.2.0, and "-rc.N" for release candidates, like ` +
        `2.0.0-rc.1.`,
    ];
  }

  const versions = tags.map(parseTag).filter((v): v is string => v !== null);
  if (versions.some((v) => semver.eq(v, version))) {
    return [`Version ${version} has already been released.`];
  }

  const latest = latestVersion(tags);
  if (!latest) {
    return [];
  }
  if (!semver.gt(version, latest)) {
    return [
      `Version ${version} must be greater than the latest release ${latest}.`,
    ];
  }

  const core = `${semver.major(version)}.${semver.minor(version)}.${semver.patch(version)}`;
  const allowed = new Set<string>();
  const latestStable = versions
    .filter((v) => !isPrerelease(v))
    .sort(semver.rcompare)[0];
  if (latestStable) {
    for (const bump of ['patch', 'minor', 'major'] as const) {
      allowed.add(semver.inc(latestStable, bump) as string);
    }
  }
  if (isPrerelease(latest)) {
    allowed.add(
      `${semver.major(latest)}.${semver.minor(latest)}.${semver.patch(latest)}`
    );
  }

  if (!allowed.has(core)) {
    const list = [...allowed].sort(semver.compare).join(', ');
    return [
      `Version ${version} skips versions. After ${latest} the next release ` +
        `must be one of ${list} (or a release candidate of one of these).`,
    ];
  }
  return [];
}
