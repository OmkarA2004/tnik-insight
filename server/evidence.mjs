const CHEMBL = "https://www.ebi.ac.uk/chembl/api/data";
const EUROPE_PMC = "https://www.ebi.ac.uk/europepmc/webservices/rest/search";
const TNIK_TARGET = "CHEMBL4527";

async function getJson(url, fetcher) {
  const response = await fetcher(url, {
    headers: {Accept: "application/json"},
    signal: AbortSignal.timeout(15000)
  });
  if (!response.ok) throw new Error(`External source returned HTTP ${response.status}`);
  return response.json();
}

function cleanTerm(value) {
  return String(value || "")
    .replace(/["\\()[\]{}:*?^~]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 100);
}

function paperLink(paper) {
  if (paper.doi) return `https://doi.org/${paper.doi}`;
  if (paper.pmid) return `https://pubmed.ncbi.nlm.nih.gov/${paper.pmid}/`;
  if (paper.pmcid) return `https://europepmc.org/articles/${paper.pmcid}`;
  return "https://europepmc.org/";
}

async function searchLiterature(term, topic, fetcher) {
  const safeTerm = cleanTerm(term);
  if (!safeTerm) return {status: "not_assessed", hitCount: 0, papers: []};

  const topicQuery = topic === "tnik"
    ? '(TITLE_ABS:TNIK OR TITLE_ABS:"TRAF2 and NCK interacting kinase")'
    : '(TITLE_ABS:"pulmonary fibrosis" OR TITLE_ABS:"lung fibrosis" OR TITLE_ABS:"pulmonary fibroblast")';

  const params = new URLSearchParams({
    query: `TITLE_ABS:"${safeTerm}" AND ${topicQuery}`,
    format: "json",
    resultType: "core",
    pageSize: "10"
  });

  const data = await getJson(`${EUROPE_PMC}?${params}`, fetcher);
  const results = data.resultList?.result || [];

  return {
    status: results.length ? "found" : "empty",
    hitCount: Number(data.hitCount || 0),
    papers: results.map(paper => ({
      title: paper.title || "Untitled publication",
      authors: paper.authorString || "",
      journal: paper.journalTitle || "",
      year: paper.firstPublicationDate || paper.pubYear || "",
      pmid: paper.pmid || "",
      pmcid: paper.pmcid || "",
      doi: paper.doi || "",
      abstract: String(paper.abstractText || "").slice(0, 1800),
      url: paperLink(paper)
    }))
  };
}

async function searchChEMBL(inchiKey, fetcher) {
  if (!/^[A-Z]{14}-[A-Z]{10}-[A-Z]$/.test(inchiKey)) {
    return {status: "not_assessed", records: [], reason: "A valid standard InChIKey is required."};
  }

  const moleculeParams = new URLSearchParams({
    "molecule_structures__standard_inchi_key__exact": inchiKey,
    limit: "10"
  });

  const moleculeData = await getJson(
    `${CHEMBL}/molecule.json?${moleculeParams}`, fetcher
  );

  const molecules = (moleculeData.molecules || []).filter(
    molecule => molecule.molecule_structures?.standard_inchi_key === inchiKey
  );

  if (!molecules.length) {
    return {
      status: "empty",
      records: [],
      sourceUrl: "https://www.ebi.ac.uk/chembl/"
    };
  }

  const moleculeIds = [...new Set(molecules.map(item => item.molecule_chembl_id).filter(Boolean))];

  const activityParams = new URLSearchParams({
    target_chembl_id__exact: TNIK_TARGET,
    molecule_chembl_id__in: moleculeIds.join(","),
    limit: "100",
    order_by: "-pchembl_value"
  });

  const activityData = await getJson(
    `${CHEMBL}/activity.json?${activityParams}`, fetcher
  );

  const records = (activityData.activities || [])
    .filter(record =>
      record.target_chembl_id === TNIK_TARGET &&
      moleculeIds.includes(record.molecule_chembl_id) &&
      (!record.target_organism || record.target_organism === "Homo sapiens")
    )
    .map(record => {
      const assayType = String(record.assay_type || "").toUpperCase();
      const endpoint = String(record.standard_type || "").toUpperCase();

      let endpointContext = "Unclassified endpoint";
      if (assayType === "B") endpointContext = "Binding endpoint";
      else if (assayType === "F") endpointContext = "Possible functional assay";

      return {
        moleculeChemblId: record.molecule_chembl_id,
        targetChemblId: record.target_chembl_id,
        targetOrganism: record.target_organism || "",
        assayId: record.assay_chembl_id || "",
        assayType,
        assayDescription: record.assay_description || "",
        endpoint,
        value: record.standard_value || "",
        units: record.standard_units || "",
        relation: record.standard_relation || "",
        pchembl: record.pchembl_value || "",
        documentId: record.document_chembl_id || "",
        endpointContext,
        url: record.assay_chembl_id
          ? `https://www.ebi.ac.uk/chembl/assay_report_card/${record.assay_chembl_id}/`
          : `https://www.ebi.ac.uk/chembl/`
      };
    });

  return {
    status: records.length ? "found" : "empty",
    records,
    moleculeIds,
    sourceUrl: `https://www.ebi.ac.uk/chembl/target/${TNIK_TARGET}/`
  };
}

export async function externalEvidence(compound, fetcher = fetch) {
  const name = cleanTerm(compound.name);
  const inchiKey = String(compound.inchiKey || "").toUpperCase();

  const [bioactivityResult, tnikLiteratureResult, fibrosisLiteratureResult] =
    await Promise.allSettled([
      searchChEMBL(inchiKey, fetcher),
      searchLiterature(name, "tnik", fetcher),
      searchLiterature(name, "fibrosis", fetcher)
    ]);

  const result = {
    retrievedAt: new Date().toISOString(),
    bioactivity: bioactivityResult.status === "fulfilled"
      ? bioactivityResult.value
      : {status: "not_assessed", records: [], error: "ChEMBL lookup unavailable."},
    literature: {
      tnik: tnikLiteratureResult.status === "fulfilled"
        ? tnikLiteratureResult.value
        : {status: "not_assessed", hitCount: 0, papers: [], error: "Literature lookup unavailable."},
      fibrosis: fibrosisLiteratureResult.status === "fulfilled"
        ? fibrosisLiteratureResult.value
        : {status: "not_assessed", hitCount: 0, papers: [], error: "Literature lookup unavailable."}
    }
  };

  return result;
}
