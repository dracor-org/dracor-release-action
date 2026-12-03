import { describe, expect, it } from 'vitest';
import {
  checkVersion,
  latestVersion,
  nextVersion,
  parseTag,
} from '../src/version.js';

describe('parseTag', () => {
  it('accepts bare and v-prefixed versions', () => {
    expect(parseTag('1.2.3')).toBe('1.2.3');
    expect(parseTag('v2.0.0')).toBe('2.0.0');
    expect(parseTag('1.0.0-rc.1')).toBe('1.0.0-rc.1');
  });

  it('ignores other tags', () => {
    expect(parseTag('bak')).toBeNull();
    expect(parseTag('1.0')).toBeNull();
    expect(parseTag('release-1.0.0')).toBeNull();
  });
});

describe('latestVersion', () => {
  it('returns null without version tags', () => {
    expect(latestVersion([])).toBeNull();
    expect(latestVersion(['bak'])).toBeNull();
  });

  it('compares versions semantically', () => {
    expect(latestVersion(['1.9.0', '1.10.0', 'v1.2.0'])).toBe('1.10.0');
    expect(latestVersion(['1.0.0-rc.1', '1.0.0-rc.2'])).toBe('1.0.0-rc.2');
    expect(latestVersion(['1.0.0-rc.1', '1.0.0'])).toBe('1.0.0');
  });
});

describe('nextVersion', () => {
  it('starts with a release candidate', () => {
    expect(nextVersion(null, 'auto')).toBe('1.0.0-rc.1');
  });

  it('follows a release candidate with the stable version', () => {
    expect(nextVersion('1.0.0-rc.1', 'auto')).toBe('1.0.0');
    expect(nextVersion('2.0.0-rc.3', 'auto')).toBe('2.0.0');
  });

  it('increments the minor version by default', () => {
    expect(nextVersion('1.0.0', 'auto')).toBe('1.1.0');
    expect(nextVersion('1.4.2', 'auto')).toBe('1.5.0');
  });

  it('applies an explicit bump', () => {
    expect(nextVersion('1.4.2', 'patch')).toBe('1.4.3');
    expect(nextVersion('1.4.2', 'minor')).toBe('1.5.0');
    expect(nextVersion('1.4.2', 'major')).toBe('2.0.0');
  });
});

describe('checkVersion', () => {
  const tags = ['1.0.0-rc.1', '1.0.0', '1.1.0', '1.2.0'];

  it.each(['1.2.1', '1.3.0', '2.0.0', '2.0.0-rc.1', '1.3.0-rc.2'])(
    'accepts the successor %s of 1.2.0',
    (v) => {
      expect(checkVersion(v, tags)).toEqual([]);
    }
  );

  it.each([
    ['1.5.0', /skips versions/],
    ['3.0.0', /skips versions/],
    ['1.2.0', /already been released/],
    ['1.1.5', /greater than the latest/],
    ['v1.3.0', /not a valid version/],
    ['1.3', /not a valid version/],
    ['1.3.0-beta.1', /not a valid version/],
    ['1.3.0-rc.0', /not a valid version/],
    ['01.3.0', /not a valid version/],
    ['1.03.0', /not a valid version/],
  ])('rejects %s after 1.2.0', (v, message) => {
    const problems = checkVersion(v, tags);
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatch(message);
  });

  it('treats v-prefixed tags as released versions', () => {
    expect(checkVersion('2.0.0', ['v2.0.0'])[0]).toMatch(/already/);
    expect(checkVersion('2.1.0', ['v2.0.0'])).toEqual([]);
  });

  it('allows the stable version or another candidate after a candidate', () => {
    expect(checkVersion('1.0.0', ['1.0.0-rc.1'])).toEqual([]);
    expect(checkVersion('1.0.0-rc.2', ['1.0.0-rc.1'])).toEqual([]);
    expect(checkVersion('1.1.0', ['1.0.0-rc.1'])[0]).toMatch(/skips/);
    expect(checkVersion('1.3.0', ['1.2.0', '1.3.0-rc.1'])).toEqual([]);
  });

  it('accepts any valid version for the first release', () => {
    expect(checkVersion('1.0.0', [])).toEqual([]);
    expect(checkVersion('0.1.0', ['bak'])).toEqual([]);
  });
});
