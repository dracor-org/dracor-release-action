export interface ZenodoInfo {
  data: Record<string, unknown>;
  title: string | null;
  license: string | null;
  // ISO 639-2 or 639-3 code
  language: string | null;
  doi: string | null;
}

/**
 * Parse .zenodo.json. Throws if the file is not valid JSON.
 */
export function readZenodo(text: string): ZenodoInfo {
  let data: Record<string, unknown>;
  try {
    data = JSON.parse(text);
  } catch (e) {
    throw new Error(`.zenodo.json is not valid JSON: ${(e as Error).message}`, {
      cause: e,
    });
  }
  // the license can be given as a string or as an object with an id
  const license = data.license as string | { id?: string } | undefined;
  return {
    data,
    title: typeof data.title === 'string' ? data.title : null,
    license: typeof license === 'string' ? license : (license?.id ?? null),
    language: typeof data.language === 'string' ? data.language : null,
    doi: typeof data.doi === 'string' ? data.doi : null,
  };
}

/**
 * Set version, publication date and a missing license in .zenodo.json,
 * keeping its indentation.
 */
export function updateZenodo(
  text: string,
  update: { version: string; date: string; license?: string }
): string {
  const data = JSON.parse(text);
  data.version = update.version;
  data.publication_date = update.date;
  if (update.license && !data.license) {
    data.license = update.license;
  }
  const indent = text.match(/^[{[]\r?\n([ \t]+)/)?.[1] ?? 2;
  return JSON.stringify(data, null, indent) + '\n';
}
