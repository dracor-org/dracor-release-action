const DOI = /^10\.\d{4,9}\/\S+$/;

/**
 * Normalize a DOI by removing a resolver URL or `doi:` prefix. Returns null if
 * the result is not a DOI.
 */
export function normalizeDoi(input: string): string | null {
  const doi = input
    .trim()
    .replace(/^(https?:\/\/(dx\.)?doi\.org\/|doi:)/i, '')
    .trim();
  return DOI.test(doi) ? doi : null;
}

/**
 * Get the record ID from a Zenodo DOI (10.5281/zenodo.NNN).
 */
export function zenodoRecordId(doi: string): string | null {
  const m = doi.match(/^10\.5281\/zenodo\.(\d+)$/i);
  return m ? m[1] : null;
}

export type ConceptCheck =
  | { ok: true }
  | { ok: false; conceptDoi: string }
  | { ok: null; reason: string };

/**
 * Ask Zenodo whether a DOI is the concept DOI ("Cite all versions") of a
 * record. A version DOI identifies a single release and must not be used in
 * corpus.xml or CITATION.cff.
 */
export async function checkConceptDoi(
  doi: string,
  fetchFn: typeof fetch = fetch
): Promise<ConceptCheck> {
  const id = zenodoRecordId(doi);
  if (!id) {
    return { ok: null, reason: 'not a Zenodo DOI' };
  }
  try {
    // for a concept record ID Zenodo redirects to the latest version
    const res = await fetchFn(`https://zenodo.org/api/records/${id}`, {
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) {
      return { ok: null, reason: `Zenodo returned HTTP ${res.status}` };
    }
    const record = (await res.json()) as { conceptdoi?: string };
    if (!record.conceptdoi) {
      return { ok: null, reason: 'record has no concept DOI' };
    }
    return record.conceptdoi.toLowerCase() === doi.toLowerCase()
      ? { ok: true }
      : { ok: false, conceptDoi: record.conceptdoi };
  } catch (e) {
    return { ok: null, reason: (e as Error).message };
  }
}
