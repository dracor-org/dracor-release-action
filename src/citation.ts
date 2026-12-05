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
import { CorpusInfo, Editor, licenceToSpdx } from './corpus.js';
import { addLicenceHint } from './license.js';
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

export interface CreatedCitation {
  // null if corpus.xml lacks data required for CITATION.cff
  text: string | null;
  errors: string[];
  warnings: string[];
}

const ORCID = /^https:\/\/orcid\.org\/\d{4}-\d{4}-\d{4}-\d{3}[\dX]$/;

// a corpus editor as CFF person: forename and surname from persName, or the
// plain-text name split at the last space
function author(editor: Editor, warnings: string[]): string[] {
  let given = editor.forename;
  let family = editor.surname;
  if (!family) {
    const m = editor.text.match(/^(.*\S)\s+(\S+)$/);
    given = m ? m[1] : null;
    family = m ? m[2] : editor.text;
    warnings.push(
      `CITATION.cff: the name of the editor "${editor.text}" was split into ` +
        `given names "${given ?? ''}" and family names "${family}". If this ` +
        `is wrong, use <persName> with <forename> and <surname> in ` +
        `corpus.xml or correct CITATION.cff.`
    );
  }
  const q = (s: string) => quote(s, 'QUOTE_SINGLE');
  const lines = [];
  if (given) lines.push(`given-names: ${q(given)}`);
  lines.push(`family-names: ${q(family)}`);
  if (editor.ref && ORCID.test(editor.ref)) {
    lines.push(`orcid: ${q(editor.ref)}`);
  }
  return lines.map((l, i) => (i === 0 ? `  - ${l}` : `    ${l}`));
}

// wrap text for a folded block scalar
function fold(text: string, indent: string, width = 76): string[] {
  const lines: string[] = [];
  let line = '';
  for (const word of text.split(' ')) {
    if (line && indent.length + line.length + word.length + 1 > width) {
      lines.push(indent + line);
      line = word;
    } else {
      line = line ? `${line} ${word}` : word;
    }
  }
  if (line) lines.push(indent + line);
  return lines;
}

/**
 * Create CITATION.cff from corpus.xml for a corpus that does not have one yet.
 * The editors in the titleStmt become the authors. Returns errors if
 * corpus.xml lacks the title, editors or licence.
 */
export function createCitation(
  corpus: CorpusInfo,
  repository: string
): CreatedCitation {
  const errors: string[] = [];
  const warnings: string[] = [];
  const missing = (what: string) =>
    errors.push(
      `CITATION.cff is missing and cannot be created from corpus.xml: ` +
        `${what}. Add it to corpus.xml or add a CITATION.cff.`
    );

  if (!corpus.title) {
    missing('no <title> in <titleStmt>');
  }
  if (!corpus.editors.length) {
    missing('no <editor> in <titleStmt> to use as authors');
  }
  const license = licenceToSpdx(corpus.licence?.target ?? null);
  if (corpus.licence?.target && !license) {
    missing(`the licence ${corpus.licence.target} is not recognised`);
  } else if (!license) {
    errors.push(
      `CITATION.cff is missing and cannot be created from corpus.xml: ` +
        `corpus.xml declares no licence. ${addLicenceHint()}`
    );
  }
  if (errors.length) {
    return { text: null, errors, warnings };
  }

  const q = (s: string) => quote(s, 'QUOTE_SINGLE');
  const title = corpus.acronym
    ? `${corpus.title} (${corpus.acronym})`
    : (corpus.title as string);
  const frontend = corpus.name ? `https://dracor.org/${corpus.name}` : null;

  const lines = [
    '# Created from corpus.xml by the DraCor release action.',
    `cff-version: 1.2.0`,
    `title: ${q(title)}`,
    `message: ${q('If you use this corpus, please cite it as below.')}`,
    'type: dataset',
    'authors:',
    ...corpus.editors.flatMap((e) => author(e, warnings)),
    'identifiers:',
    '  - type: url',
    `    value: ${q(`https://github.com/${repository}`)}`,
  ];
  if (frontend) {
    lines.push(`url: ${q(frontend)}`);
  }
  if (corpus.description) {
    const explore = frontend
      ? ` Explore the corpus in the DraCor frontend: ${frontend}`
      : '';
    lines.push('abstract: >-', ...fold(corpus.description + explore, '  '));
  } else {
    warnings.push(
      'CITATION.cff: no abstract, since corpus.xml has no <projectDesc>.'
    );
  }
  lines.push(
    'keywords:',
    '  - Plays',
    '  - Text Encoding Initiative',
    '  - TEI',
    `license: ${license}`,
    '# version and date-released are set by the release workflow'
  );
  return { text: lines.join('\n') + '\n', errors, warnings };
}

export interface CitationUpdate {
  version: string;
  date: string;
  doi?: string;
  // SPDX id, only set if there is no license yet
  license?: string;
}

/**
 * Set version, release date and optionally the concept DOI and a missing
 * license in CITATION.cff. The values are replaced in the text, so comments
 * and formatting are preserved. Commented-out fields from the template that
 * are set here are removed.
 */
export function updateCitation(text: string, update: CitationUpdate): string {
  let source = text.replace(/^#\s*(version|date-released):.*\r?\n?/gm, '');
  if (update.license) {
    source = source.replace(/^#\s*license:.*\r?\n?/gm, '');
  }
  if (update.doi) {
    source = source.replace(
      /^[ \t]*#\s*- type: doi[ \t]*\r?\n[ \t]*#\s*value:.*\r?\n?/m,
      ''
    );
  }

  if (update.license && !parse(source).has('license')) {
    source = setValue(source, 'license', update.license);
  }
  source = setValue(source, 'version', update.version, 'date-released');
  source = setValue(source, 'date-released', update.date);
  if (update.doi) {
    if (parse(source).has('doi')) source = setValue(source, 'doi', update.doi);
    source = setDoiIdentifier(source, update.doi);
  }
  return source;
}
