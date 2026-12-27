# Amplicon runs: from search to pipeline

This guide takes amplicon sequencing runs from KSADB search results to a
ready-to-run nf-core/ampliseq pipeline. Five steps. No account needed:
your collection lives in your browser.

## 1. Find amplicon runs

Open **Search** and expand the advanced filters. Set **Strategy** to
*Amplicon*. Narrow the set with **Country** (SA keeps it Saudi-scoped), or
type an organism or marker into the search box.

![Search page with the Strategy filter set to Amplicon. The results table lists amplicon runs with study, organism, platform, and size.](../assets/img/01-search-amplicon.png)

The results table shows every matching run. Tick the rows you want, or use
**Group by study** to collect a whole study at once.

## 2. Inspect a run

Click a run to open its detail page. The **Sequencing** card confirms the
strategy, platform, and instrument. The **Study** card names the study, and
the **Sample** card carries the metadata that travels with your export:
organism, tax id, region, coordinates, and collection date.

![Run detail for ERR18288775, a 16S amplicon run from the Rub' al-Khali desert survey. Strategy is AMPLICON, and the Sample card shows location and collection date.](../assets/img/02-run-detail.png)

Click **+ Add to collection**. The collection counter in the footer updates.

## 3. Review the collection

Open **Collection** from the secondary navigation. Your runs are listed
with organism, country, and size, and the summary line counts items, total
size, organisms, and countries.

![Collection page holding three amplicon runs. The nf-core/ampliseq card sits below with the Run on selector and three download buttons.](../assets/img/03-collection-export.png)

Add a note to any row if you want free text carried through to the export.
Notes never overwrite catalog data.

## 4. Export as nf-core/ampliseq

In the **nf-core/ampliseq** card, pick your executor from **Run on**:
SLURM, LSF, Kubernetes, Docker, or local. Then download the three files:

- The run script fetches FASTQ from ENA, writes the amplicon samplesheet,
  pulls per-sample metadata from the catalog, and launches nf-core/ampliseq.
- The samplesheet (CSV) is the sample-to-run table the pipeline reads.
- The metadata (TSV) carries organism, tax id, host, tissue, country,
  region, collection date, and coordinates for each sample.

!!! tip "Controls and read orientation"
    The samplesheet includes blank `control` and `quant_reading` columns.
    Mark negative controls, like blank samples, in the `control` column so
    the pipeline can run decontamination. Use one amplicon type per
    samplesheet, and add `--single_end` for single-end reads.

## 5. Run the pipeline

On your compute, run the downloaded script with the samplesheet and
metadata files beside it. nf-core/ampliseq handles trimming, denoising, and
taxonomic assignment; the metadata TSV feeds your diversity analysis.