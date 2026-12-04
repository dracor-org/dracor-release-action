import { readFileSync } from 'fs';
import { describe, expect, it } from 'vitest';
import { readZenodo, updateZenodo } from '../src/zenodo.js';

describe('zenodo', () => {
  it('reads title and license', () => {
    const info = readZenodo(
      readFileSync('__fixtures__/corpora/zenodo.json', 'utf-8')
    );
    expect(info.title).toBe('DraCor API');
    expect(info.language).toBe('eng');
    expect(readZenodo('{"license": {"id": "cc0-1.0"}}').license).toBe(
      'cc0-1.0'
    );
  });

  it('adds a missing license but keeps an existing one', () => {
    const update = { version: '1.0.0', date: '2026-12-03', license: 'cc0-1.0' };
    expect(JSON.parse(updateZenodo('{}', update)).license).toBe('cc0-1.0');
    expect(JSON.parse(updateZenodo('{"license": null}', update)).license).toBe(
      'cc0-1.0'
    );
    expect(
      JSON.parse(updateZenodo('{"license": "cc-by-4.0"}', update)).license
    ).toBe('cc-by-4.0');
  });

  it('rejects invalid JSON', () => {
    expect(() => readZenodo('{')).toThrow(/not valid JSON/);
  });

  it('sets version and date, keeping the indentation', () => {
    const text = '{\n    "title": "X"\n}\n';
    expect(updateZenodo(text, { version: '1.0.0', date: '2026-12-03' })).toBe(
      '{\n    "title": "X",\n    "version": "1.0.0",\n' +
        '    "publication_date": "2026-12-03"\n}\n'
    );
  });
});
