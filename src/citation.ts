import { Ajv } from 'ajv';
import addFormats from 'ajv-formats';
import {
  Document,
  isMap,
  isPair,
  isScalar,
  isSeq,
  parseDocument,
  Scalar,
} from 'yaml';
import schema from './schemas/cff-1.2.0.json' with { type: 'json' };

export interface CitationInfo {
  data: Record<string, unknown>;
  title: string | null;
  version: string | null;
  dois: string[];
  urls: string[];
  licenses: string[];
  placeholders: string[];
}

const PLACEHOLDERS = [
  'Firstname',
  'Lastname',
  'Describe your corpus',
  'dracor-org/newdracor',
  'dracor.org/new',
];

function parse(text: string): Document {
  const doc = parseDocument(text);
  if (doc.errors.length) {
    throw new Error(
      `CITATION.cff is not valid YAML: ${doc.errors.map((e) => e.message).join('; ')}`
    );
  }
  return doc;
}

/**
 * Parse CITATION.cff and extract the information relevant for a release.
 * Throws if the file is not valid YAML.
 */
export function readCitation(text: string): CitationInfo {
  const data = (parse(text).toJS() ?? {}) as Record<string, unknown>;
  const identifiers = Array.isArray(data.identifiers)
    ? (data.identifiers as { type?: string; value?: string }[])
    : [];
  const strings = (v: unknown) =>
    (Array.isArray(v) ? v : [v]).filter(
      (s): s is string => typeof s === 'string'
    );

  return {
    data,
    title: typeof data.title === 'string' ? data.title : null,
    version: data.version != null ? String(data.version) : null,
    dois: [
      ...strings(data.doi),
      ...identifiers
        .filter((i) => i.type === 'doi')
        .map((i) => String(i.value)),
    ],
    urls: [
      ...strings(data['repository-code']),
      ...strings(data.url),
      ...identifiers
        .filter((i) => i.type === 'url')
        .map((i) => String(i.value)),
    ],
    licenses: strings(data.license),
    placeholders: PLACEHOLDERS.filter((p) => JSON.stringify(data).includes(p)),
  };
}

/**
 * Validate the CITATION.cff data against the CFF 1.2.0 JSON schema. Returns a
 * list of error messages.
 */
export function validateCitation(data: Record<string, unknown>): string[] {
  const ajv = new Ajv({ allErrors: true, strict: false });
  addFormats.default(ajv);
  const validate = ajv.compile(schema);
  if (validate(data)) return [];
  return (validate.errors ?? []).map(
    (e) => `${e.instancePath || '/'} ${e.message ?? 'is invalid'}`
  );
}

type Quote = 'QUOTE_SINGLE' | 'QUOTE_DOUBLE';

// quote style of new values, taken from cff-version so we match the file
function quoteStyle(doc: Document): Quote {
  const node = doc.get('cff-version', true);
  return isScalar(node) && node.type === 'QUOTE_DOUBLE'
    ? 'QUOTE_DOUBLE'
    : 'QUOTE_SINGLE';
}

function quote(value: string, style: Quote): string {
  return style === 'QUOTE_DOUBLE'
    ? JSON.stringify(value)
    : `'${value.replace(/'/g, "''")}'`;
}

function replaceRange(source: string, range: [number, number], text: string) {
  return source.slice(0, range[0]) + text + source.slice(range[1]);
}

// line ending of the file, so inserted lines match the existing ones
function lineEnding(source: string): string {
  return source.includes('\r\n') ? '\r\n' : '\n';
}

// lines are joined with \n and converted to the line ending of the file
function appendLines(source: string, lines: string): string {
  const eol = lineEnding(source);
  const sep = source === '' || source.endsWith('\n') ? '' : eol;
  return `${source}${sep}${lines.replace(/\n/g, eol)}${eol}`;
}

// replace a scalar keeping its quotes, or quote it like the rest of the file
function replaceScalar(source: string, node: Scalar, value: string, q: Quote) {
  const style =
    node.type === 'QUOTE_DOUBLE' || node.type === 'QUOTE_SINGLE'
      ? node.type
      : q;
  const [start, end] = node.range!;
  // an empty value (`key:`) starts right after the colon
  const space = source[start - 1] === ':' ? ' ' : '';
  return replaceRange(source, [start, end], space + quote(value, style));
}

function setValue(
  source: string,
  key: string,
  value: string,
  before?: string
): string {
  const doc = parse(source);
  const node = doc.get(key, true);
  if (isScalar(node) && node.range) {
    return replaceScalar(source, node, value, quoteStyle(doc));
  }
  if (node !== undefined) {
    throw new Error(`CITATION.cff: ${key} is not a single value`);
  }
  const line = `${key}: ${quote(value, quoteStyle(doc))}`;

  // insert before the line of another top-level key if it exists
  const pair = before
    ? (doc.contents as { items?: unknown[] } | null)?.items?.find(
        (p) => isPair(p) && isScalar(p.key) && p.key.value === before
      )
    : undefined;
  if (isPair(pair) && isScalar(pair.key) && pair.key.range) {
    const pos = pair.key.range[0];
    return replaceRange(source, [pos, pos], `${line}${lineEnding(source)}`);
  }
  return appendLines(source, line);
}

function setDoiIdentifier(source: string, doi: string): string {
  const doc = parse(source);
  const q = quoteStyle(doc);
  const identifiers = doc.get('identifiers', true);

  if (identifiers === undefined) {
    return appendLines(
      source,
      `identifiers:\n  - type: doi\n    value: ${quote(doi, q)}`
    );
  }
  if (!isSeq(identifiers) || identifiers.flow) {
    throw new Error('CITATION.cff: identifiers must be a block list');
  }

  // replace an existing Zenodo DOI, keep other DOIs (e.g. of a paper)
  for (const item of identifiers.items) {
    if (
      isMap(item) &&
      item.get('type') === 'doi' &&
      /^10\.5281\/zenodo\./i.test(String(item.get('value')))
    ) {
      const value = item.get('value', true);
      if (isScalar(value) && value.range) {
        return replaceScalar(source, value, doi, q);
      }
    }
  }

  // insert as first item, using the indentation of the existing first item
  const first = identifiers.items[0] as { range?: [number, number, number] };
  if (!first?.range) {
    throw new Error('CITATION.cff: cannot add the DOI to identifiers');
  }
  const lineStart = source.lastIndexOf('\n', first.range[0] - 1) + 1;
  const prefix = source.slice(lineStart, first.range[0]);
  const indent = prefix.replace('-', ' ');
  const eol = lineEnding(source);
  return replaceRange(
    source,
    [lineStart, lineStart],
    `${prefix}type: doi${eol}${indent}value: ${quote(doi, q)}${eol}`
  );
}

export interface CitationUpdate {
  version: string;
  date: string;
  doi?: string;
}

/**
 * Set version, release date and optionally the concept DOI in CITATION.cff.
 * The values are replaced in the text, so comments and formatting are
 * preserved. Commented-out fields from the template that are set here are
 * removed.
 */
export function updateCitation(text: string, update: CitationUpdate): string {
  let source = text.replace(/^#\s*(version|date-released):.*\r?\n?/gm, '');
  if (update.doi) {
    source = source.replace(
      /^[ \t]*#\s*- type: doi[ \t]*\r?\n[ \t]*#\s*value:.*\r?\n?/m,
      ''
    );
  }

  source = setValue(source, 'version', update.version, 'date-released');
  source = setValue(source, 'date-released', update.date);
  if (update.doi) {
    if (parse(source).has('doi')) source = setValue(source, 'doi', update.doi);
    source = setDoiIdentifier(source, update.doi);
  }
  return source;
}
