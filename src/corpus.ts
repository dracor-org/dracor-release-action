import { DOMParser } from '@xmldom/xmldom';
import xpath from 'xpath';

export interface Editor {
  // the whole name, with whitespace normalized
  text: string;
  // from persName/forename and persName/surname if given
  forename: string | null;
  surname: string | null;
  ref: string | null;
}

export interface CorpusInfo {
  root: string;
  name: string | null;
  title: string | null;
  acronym: string | null;
  editors: Editor[];
  // the projectDesc as plain text
  description: string | null;
  // BCP 47 tags from profileDesc/langUsage/language/@ident
  languages: string[];
  repo: string | null;
  // all idno elements with a type of "doi" in any capitalisation
  dois: { type: string; value: string }[];
  licence: { target: string | null; text: string } | null;
  placeholders: string[];
}

const PLACEHOLDERS = ['New Drama Corpus', 'Describe your corpus', 'yyyy-mm-dd'];

const select = xpath.useNamespaces({
  tei: 'http://www.tei-c.org/ns/1.0',
  xml: 'http://www.w3.org/XML/1998/namespace',
});

// the corpus header can be the root element or wrapped in the deprecated
// dracorCorpus or teiCorpus elements (see dutil:corpus-header in dracor-api)
const HEADER =
  '/*[self::tei:teiHeader or tei:teiHeader]/descendant-or-self::tei:teiHeader[1]';
const PUB = `${HEADER}/tei:fileDesc/tei:publicationStmt`;

function normalize(s: string): string | null {
  const value = s.replace(/\s+/g, ' ').trim();
  return value === '' ? null : value;
}

function str(expr: string, doc: Node): string | null {
  return normalize(select(`string(${expr})`, doc, true) as string);
}

// all text of the selected nodes joined with spaces, e.g. several forenames
function texts(expr: string, node: Node): string | null {
  const nodes = select(expr, node) as unknown as Node[];
  return normalize(nodes.map((n) => n.textContent ?? '').join(' '));
}

/**
 * Parse corpus.xml and extract the information relevant for a release.
 * Throws if the file is not well-formed XML.
 */
export function readCorpus(xml: string): CorpusInfo {
  const errors: string[] = [];
  let doc: Document | undefined;
  try {
    doc = new DOMParser({
      onError: (level, msg) => {
        if (level !== 'warning') errors.push(msg);
      },
    }).parseFromString(xml, 'text/xml') as unknown as Document;
  } catch (e) {
    // xmldom throws on fatal errors
    errors.push((e as Error).message);
  }
  if (!doc?.documentElement || errors.length) {
    throw new Error(`corpus.xml is not well-formed: ${errors.join('; ')}`);
  }

  const dois = (
    select(
      `${PUB}/tei:idno[translate(@type, 'DOI', 'doi') = 'doi']`,
      doc
    ) as unknown as Element[]
  ).map((e) => ({
    type: e.getAttribute('type') as string,
    value: (e.textContent ?? '').trim(),
  }));

  const licenceEl = select(
    `${PUB}/tei:availability/tei:licence[1]`,
    doc,
    true
  ) as unknown as Element | undefined;

  const editors = (
    select(
      `${HEADER}/tei:fileDesc/tei:titleStmt/tei:editor`,
      doc
    ) as unknown as Element[]
  )
    .map((e) => ({
      text: normalize(e.textContent ?? '') ?? '',
      forename: texts('tei:persName/tei:forename', e),
      surname: texts('tei:persName/tei:surname', e),
      ref: e.getAttribute('ref'),
    }))
    .filter((e) => e.text !== '');

  return {
    root: doc.documentElement.localName ?? doc.documentElement.nodeName,
    name: str(
      `${PUB}/tei:idno[not(@type) or (@type = "URI" and @xml:base = "https://dracor.org/")][1]`,
      doc
    ),
    title: str(`${HEADER}/tei:fileDesc/tei:titleStmt/tei:title[1]`, doc),
    acronym: str(
      `${HEADER}/tei:fileDesc/tei:titleStmt/tei:title[@type = "acronym"][1]`,
      doc
    ),
    editors,
    description: str(`${HEADER}/tei:encodingDesc/tei:projectDesc`, doc),
    languages: (
      select(
        `${HEADER}/tei:profileDesc/tei:langUsage/tei:language/@ident`,
        doc
      ) as unknown as Attr[]
    )
      .map((a) => a.value.trim())
      .filter((l) => l !== ''),
    repo: str(
      `(${PUB}/tei:idno[@type = "repo"] | ${PUB}/tei:ref[@type = "repo"]/@target)[1]`,
      doc
    ),
    dois,
    licence: licenceEl
      ? {
          target: licenceEl.getAttribute('target'),
          text: (licenceEl.textContent ?? '').trim(),
        }
      : null,
    placeholders: PLACEHOLDERS.filter((p) => xml.includes(p)),
  };
}

function escapeXml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/**
 * Add or replace the DOI idno in the publicationStmt of corpus.xml. This is a
 * text edit, so the formatting of the rest of the file is preserved. The new
 * idno is inserted after the one with the corpus name, using its indentation.
 */
export function setCorpusDoi(xml: string, doi: string): string {
  const idno = `<idno type="doi">${escapeXml(doi)}</idno>`;
  const { start, end } = publicationStmt(xml);

  // only replace a DOI in the publicationStmt, not one of a cited source
  const pub = xml.slice(start, end);
  const existing = /<idno\s+type="doi"\s*>[^<]*<\/idno>/i;
  if (existing.test(pub)) {
    return xml.slice(0, start) + pub.replace(existing, idno) + xml.slice(end);
  }

  const m = nameIdno(xml, start, end);
  if (!m) {
    throw new Error('No idno with the corpus name found in corpus.xml');
  }
  const pos = m.index + m[0].length;
  return `${xml.slice(0, pos)}${lineEnding(xml)}${m[1]}${idno}${xml.slice(pos)}`;
}

/**
 * Set the licence in the availability of the publicationStmt of corpus.xml.
 * Like setCorpusDoi this is a text edit. An existing licence element only gets
 * the new target, keeping its content; otherwise the licence is added to the
 * availability, which is added at the end of the publicationStmt if missing.
 */
export function setCorpusLicence(
  xml: string,
  url: string,
  label: string
): string {
  const target = `target="${escapeXml(url).replace(/"/g, '&quot;')}"`;
  const licence = `<licence ${target}>${escapeXml(label)}</licence>`;
  const { start, end } = publicationStmt(xml);
  const pub = xml.slice(start, end);
  const splice = (from: number, to: number, text: string) =>
    xml.slice(0, start + from) + text + xml.slice(start + to);

  // start tags, also self-closing; group 1 are the attributes
  const startTag = (name: string) =>
    new RegExp(`<${name}(\\s[^>]*?)?(/?)>`).exec(pub);

  const existing = startTag('licence');
  if (existing) {
    const attrs = existing[1] ?? '';
    const re = /(\s)target\s*=\s*("[^"]*"|'[^']*')/;
    const newAttrs = re.test(attrs)
      ? attrs.replace(re, (_, space: string) => space + target)
      : `${attrs} ${target}`;
    return splice(
      existing.index,
      existing.index + existing[0].length,
      `<licence${newAttrs}${existing[2]}>`
    );
  }

  // indentation of the children of publicationStmt and one level below
  const eol = lineEnding(xml);
  const pubIndent = indentAt(xml, start) ?? '';
  const childIndent = (pos?: number) =>
    (pos !== undefined ? indentAt(xml, pos) : null) ??
    nameIdno(xml, start, end)?.[1] ??
    `${pubIndent}  `;
  const stepOf = (indent: string) =>
    indent.length > pubIndent.length && indent.startsWith(pubIndent)
      ? indent.slice(pubIndent.length)
      : '  ';

  const availability = startTag('availability');
  if (availability) {
    const indent = childIndent(start + availability.index);
    const inner = `${eol}${indent}${stepOf(indent)}${licence}`;
    const from = availability.index;
    const to = from + availability[0].length;
    const attrs = availability[1] ?? '';
    return availability[2]
      ? splice(
          from,
          to,
          `<availability${attrs}>${inner}${eol}${indent}</availability>`
        )
      : splice(to, to, inner);
  }

  const lineStart = xml.lastIndexOf('\n', end) + 1;
  if (lineStart > start && /^[ \t]*$/.test(xml.slice(lineStart, end))) {
    const indent = childIndent();
    const block =
      `${indent}<availability>${eol}${indent}${stepOf(indent)}${licence}` +
      `${eol}${indent}</availability>${eol}`;
    return xml.slice(0, lineStart) + block + xml.slice(lineStart);
  }
  return splice(
    end - start,
    end - start,
    `<availability>${licence}</availability>`
  );
}

// the indentation before pos if it starts its line, otherwise null
function indentAt(xml: string, pos: number): string | null {
  const before = xml.slice(xml.lastIndexOf('\n', pos - 1) + 1, pos);
  return /^[ \t]*$/.test(before) ? before : null;
}

function lineEnding(xml: string): string {
  return xml.includes('\r\n') ? '\r\n' : '\n';
}

function publicationStmt(xml: string): { start: number; end: number } {
  const start = xml.search(/<publicationStmt[\s>]/);
  const end = xml.indexOf('</publicationStmt>', start);
  if (start < 0 || end < 0) {
    throw new Error('No publicationStmt found in corpus.xml');
  }
  return { start, end };
}

// the line of the idno with the corpus name; group 1 is its indentation
function nameIdno(
  xml: string,
  start: number,
  end: number
): RegExpExecArray | null {
  const re = /^([ \t]*)<idno(\s[^>]*)?>[^<]*<\/idno>[^\r\n]*$/gm;
  re.lastIndex = start;
  let m;
  while ((m = re.exec(xml)) && m.index < end) {
    const attrs = m[2] ?? '';
    if (!/\btype=/.test(attrs) || /\btype="URI"/.test(attrs)) {
      return m;
    }
  }
  return null;
}

/**
 * Map a licence URL to an SPDX identifier, as used in CITATION.cff.
 */
export function licenceToSpdx(target: string | null): string | null {
  if (!target) return null;
  if (
    /creativecommons\.org\/((share-your-work\/)?public-domain\/cc0|publicdomain\/zero)/.test(
      target
    )
  ) {
    return 'CC0-1.0';
  }
  const m = target.match(/creativecommons\.org\/licenses\/([a-z-]+)\/(\d\.\d)/);
  return m ? `CC-${m[1].toUpperCase()}-${m[2]}` : null;
}
