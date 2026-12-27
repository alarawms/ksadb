export async function apiGet<T>(path: string): Promise<T> {
  const res = await fetch(`/api${path}`, { cache: "no-store" });
  if (!res.ok) throw new Error(`API ${path} -> ${res.status}`);
  return res.json();
}

export interface RunItem {
  run_accession: string;
  bioproject_accession: string | null;
  biosample_accession: string | null;
  total_bases: number | null;
  platform: string | null;
  instrument_model: string | null;
  library_strategy: string | null;
  organism: string | null;
  center_name: string | null;
  institution_name: string | null;
  geo_loc_name: string | null;
  source: string;
  year: number | null;
  published_dt: string | null;
  is_saudi_submitter: boolean;
  is_pathogen: boolean;
  is_wgs: boolean;
}

export interface SearchResponse {
  total: number;
  page: number;
  page_size: number;
  items: RunItem[];
}

export interface StatsSummary {
  total_runs: number;
  unique_bioprojects: number;
  unique_biosamples: number;
  total_bases: number;
  date_min: string | null;
  date_max: string | null;
}

export interface TimeseriesPoint { year: number; runs: number; total_bases: number; }
export interface TopRow { name: string; runs: number; total_bases: number; }

export interface RecordOut extends RunItem {
  total_spots: number | null;
  file_size_mb: number | null;
  organization_name: string | null;
  library_source: string | null;
  study_title: string | null;
  study_abstract: string | null;
  ncbi_url: string;
  ena_url: string;
}

export interface FacetsResponse {
  platforms: { name: string; runs: number }[];
}

export interface InstitutionListItem {
  name: string;
  is_saudi: boolean;
  runs: number;
}

export interface InstitutionListResponse {
  items: InstitutionListItem[];
}

export interface ProjectOut {
  bioproject_accession: string;
  title: string | null;
  abstract: string | null;
  institution_name: string | null;
  runs_count: number;
  total_bases: number;
  runs: RunItem[];
}

export interface InstitutionOut {
  name: string;
  is_saudi: boolean;
  runs: number;
  total_bases: number;
  unique_bioprojects: number;
}

// Harmonized institution aggregate (R2, built at sync time from the
// center-name map). `state`: curated = deterministic dictionary match,
// predicted = LLM/harmonization suggestion, unmapped = not yet harmonized.
export interface InstitutionAgg {
  name: string;
  runs: number;
  studies: number;
  total_bases: number;
  state: "curated" | "predicted" | "unmapped";
  is_saudi: boolean;
  is_institution: boolean;
  raw_variants: string[];
}

// Per-project enrichment (keywords + ENVO habitats), precomputed at sync
// time from the O1 ontology artifacts — served via the R2 aggregate path.
export interface ProjectOrganism {
  name: string;
  runs: number;
  tax_id: string | null;
  status: string | null;
  environment: string | null;
}
export interface InstitutionProject {
  accession: string;
  title: string | null;
  runs: number;
  samples: number;
  bytes: number;
  state: "curated" | "predicted" | "unmapped";
  first_date: string | null;
  last_date: string | null;
  keywords: string[];
  environments: string[];
  organisms: ProjectOrganism[];
}
export interface InstitutionProjectsEntry {
  runs: number;
  projects_count: number;
  projects: InstitutionProject[];
}
export type InstitutionProjectsAgg = Record<string, InstitutionProjectsEntry>;

// O9 — publications: study → linked papers + citation counts. Built by
// sync/literature.py (Europe PMC mentions + NCBI elink formal links +
// OpenAlex/Crossref citation counts); served from R2 like every aggregate.
export interface PublicationPaper {
  pmid?: string | null;
  pmcid?: string | null;
  doi?: string | null;
  title?: string | null;
  journal?: string | null;
  year?: number | null;
  citations?: number | null;
  sources: string[]; // "formal" (NCBI elink) | "mention" (Europe PMC text)
}
export interface PublicationProject {
  title?: string | null;
  institution?: string | null;
  papers: PublicationPaper[];
  error?: string;
}
/** Slim per-project slice of the publications aggregate (see
 *  /api/v2/publications/[bioproject]). */
export interface PubLookup {
  bioproject: string;
  found: boolean;
  title?: string | null;
  institution?: string | null;
  papers: PublicationPaper[];
}
export interface PublicationsAgg {
  generated_at?: string;
  source?: string;
  accessions: number;
  linked: number;
  papers_total: number;
  citations_total: number;
  projects: Record<string, PublicationProject>;
}

// O10 — collection-year lens: runs per sample collection year. collection_date
// is free text in ENA; unparseable values are counted (unparsed_*), never
// silently dropped. Raw samples keep their original values (overlay rule).
export interface CollectionYearAgg {
  generated_at?: string;
  years: { year: number; runs: number }[];
  dated_runs: number;
  unparsed_values: number;
  unparsed_runs: number;
  note?: string;
}

// manifest.json — per-artifact provenance index for the /data open-data page.
export interface ManifestFile {
  name: string;
  file: string;
  bytes: number;
  generated_at: string | null;
}

export interface ManifestAgg {
  generated_at?: string;
  scope?: string;
  files: ManifestFile[];
}

// Month × dimension timeline aggregate: runs per study month split by
// ENVO habitat / canonical institution (top-N per month) / curation state.
export interface ByMonthDimAgg {
  months: string[];
  total: Record<string, number>;
  habitat: Record<string, Record<string, number>>;
  institution: Record<string, Record<string, number>>;
  state: Record<string, Record<string, number>>;
}

// Global habitat profile: runs per ENVO term + O1 coverage breakdown.
export interface EnvironmentRow {
  label: string;
  envo: string | null;
  runs: number;
  pct: number;
}
export interface ByEnvironmentAgg {
  coverage: {
    total_runs: number;
    environment: number;
    organism_only: number;
    ambiguous: number;
    control: number;
    unmapped: number;
    environment_pct: number;
  };
  environments: EnvironmentRow[];
}

export interface SaudiSplitSide { runs: number; total_bases: number; }
export interface SaudiSplit { saudi: SaudiSplitSide | null; non_saudi: SaudiSplitSide | null; }

export interface PathogensResponse {
  top: TopRow[];
  by_year: TimeseriesPoint[];
}

export interface HumanStats {
  total_runs: number;
  total_bases: number;
  by_year: TimeseriesPoint[];
  top_institutions: TopRow[];
}

export interface SampleOut {
  biosample_accession: string;
  projects: string[];
  runs: RunItem[];
}

export interface SampleListItem {
  accession: string;
  runs: number;
  projects: number;
}

export interface SampleListResponse {
  items: SampleListItem[];
}

export interface V2Run {
  run_accession: string;
  study_accession: string;
  biosample_accession: string | null;
  bytes: number | null;
  spots: number | null;
  platform: string | null;
  instrument_model: string | null;
  library_strategy: string | null;
  submitted_date: string | null;
  fastq_ftp: string | null;
  fastq_bytes: string | null;
  organism: string | null;
  country: string | null;
  region: string | null;
  host: string | null;
  submitter: string | null;
  study_title: string | null;
}

export interface V2SearchResponse {
  total: number;
  page: number;
  page_size: number;
  items: V2Run[];
}

export interface V2FacetsResponse {
  countries: { name: string; runs: number }[];
  platforms: { name: string; runs: number }[];
  strategies: { name: string; runs: number }[];
  submitters: { name: string; runs: number }[];
  organisms: { name: string; runs: number }[];
}

export interface V2StudyDetail {
  accession: string;
  title: string | null;
  abstract: string | null;
  submitter: string | null;
  submitted_date: string | null;
  runs: V2Run[];
}

// Shapes of the R2 aggregate JSON files served by /api/v2/stats/[aggregate].
export interface V2StatsSummary {
  runs: number;
  studies: number;
  samples: number;
  bytes: number;
  date_min: string | null;
  date_max: string | null;
}

export interface V2MonthPoint { month: string; runs: number; bytes: number; }

// by-country/by-submitter rows carry extra columns (bytes/studies); the
// by-organism/by-platform/by-strategy rows only have { name, runs }.
export interface V2TopRow { name: string; runs: number; bytes?: number; studies?: number; }
