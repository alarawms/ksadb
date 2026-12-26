// lib/exporters.test.ts
import { describe, expect, it } from "vitest";
import {
  ampliconStats, buildAmpliconMetadataTsv, toAmpliseqRunScript, toAmpliseqSamplesheet,
  toCurlScript, toNextflowSamplesheet, toSamplesheet, toSraToolsScript,
} from "./exporters";
import type { CollectionItem } from "./collection";

const run = (acc: string, ftp: string | null = `ftp.sra/${acc}/${acc}_1.fastq.gz;ftp.sra/${acc}/${acc}_2.fastq.gz`): CollectionItem => ({
  accession: acc, type: "run", fastq_ftp: ftp, fastq_md5: "m1;m2",
  fastq_bytes: 1000, organism: "X", country: "SA",
});

describe("exporters", () => {
  it("curl script splits paired reads and verifies md5", () => {
    const s = toCurlScript([run("ERR1")]);
    expect(s).toContain("curl -O https://ftp.sra/ERR1/ERR1_1.fastq.gz");
    expect(s).toContain("curl -O https://ftp.sra/ERR1/ERR1_2.fastq.gz");
    expect(s).toContain("md5sum");
  });
  it("sra-tools script prefetches accessions", () => {
    expect(toSraToolsScript([run("ERR1"), run("ERR2")]))
      .toContain("prefetch ERR1 ERR2");
  });
  it("samplesheet maps _1/_2 pairs", () => {
    const csv = toSamplesheet([run("ERR1")]);
    expect(csv).toContain("sample,fastq_1,fastq_2");
    expect(csv).toContain("ERR1,https://ftp.sra/ERR1/ERR1_1.fastq.gz,https://ftp.sra/ERR1/ERR1_2.fastq.gz");
  });
  it("skips runs without fastq_ftp with a comment", () => {
    expect(toCurlScript([run("ERR9", null)])).toContain("skipped 1");
  });
});

const runS = (acc: string, strategy: string | null, ftp: string | null = `ftp.sra/${acc}/${acc}_1.fastq.gz;ftp.sra/${acc}/${acc}_2.fastq.gz`): CollectionItem => ({
  ...run(acc, ftp), library_strategy: strategy,
});

describe("amplicon exporters", () => {
  it("ampliconStats counts the amplicon family and share", () => {
    const stats = ampliconStats([
      runS("SRR1", "AMPLICON"), runS("SRR2", "16S rRNA-seq"),
      runS("SRR3", "WGS"), runS("SRR4", null),
    ]);
    expect(stats.amplicon).toBe(2);
    expect(stats.known).toBe(3);
    expect(stats.total).toBe(4);
  });
  it("ampliseq samplesheet is clean CSV with accession sample IDs", () => {
    const csv = toAmpliseqSamplesheet([run("SRR1")]);
    expect(csv.split("\n")[0]).toBe("sample,fastq_1,fastq_2,control,quant_reading");
    expect(csv).toContain("SRR1,https://ftp.sra/SRR1/SRR1_1.fastq.gz,https://ftp.sra/SRR1/SRR1_2.fastq.gz");
    expect(csv).not.toContain("#");
  });
  it("run script targets the chosen executor and runs ampliseq", () => {
    const s = toAmpliseqRunScript([run("SRR1")], "slurm");
    expect(s).toContain("EXEC_PROFILE=slurm");
    expect(s).toContain("nextflow run nf-core/ampliseq");
    expect(s).toContain("curl -s -L -o");
    expect(s).toContain("sample,fastq_1,fastq_2");
  });
  it("run script maps local to the standard profile", () => {
    expect(toAmpliseqRunScript([run("SRR1")], "local")).toContain("EXEC_PROFILE=standard");
  });
  it("metadata TSV is tab-separated with an ID column and fills sample fields", () => {
    const items = [run("SRR1"), run("SRR2", null)]; // SRR2 has no FASTQ -> skipped
    const tsv = buildAmpliconMetadataTsv(items, [
      { run_accession: "SRR1", organism: "Homo sapiens", tissue: "lung", country: "Saudi Arabia", collection_date: "2024-01-15" },
    ]);
    const lines = tsv.split("\n").filter((l) => l.length);
    expect(lines[0].split("\t")[0]).toBe("ID");
    expect(lines[0].split("\t")).toHaveLength(9);
    expect(lines).toHaveLength(2); // header + SRR1 only
    const cols = lines[1].split("\t");
    expect(cols[0]).toBe("SRR1");
    expect(cols).toHaveLength(9); // ID + 8 metadata columns
    expect(lines[1]).toContain("Homo sapiens");
    expect(lines[1]).toContain("lung");
    expect(tsv).not.toContain("SRR2");
  });
  it("run script embeds metadata and passes --metadata", () => {
    const items = [run("SRR1")];
    const tsv = buildAmpliconMetadataTsv(items, [
      { run_accession: "SRR1", organism: "Homo sapiens", tissue: "lung" },
    ]);
    const s = toAmpliseqRunScript(items, "slurm", tsv);
    expect(s).toContain("METADATA=ampliseq-metadata.tsv");
    expect(s).toContain('--metadata "$METADATA"');
    expect(s).toContain("Homo sapiens");
    expect(s).toContain("cat > \"$METADATA\" <<'EOF'");
  });
  it("run script omits --metadata when no metadata is given", () => {
    const s = toAmpliseqRunScript([run("SRR1")], "slurm");
    expect(s).not.toContain("--metadata");
    expect(s).not.toContain("METADATA=");
  });
  it("ampliseq samplesheet carries blank decontamination columns", () => {
    const csv = toAmpliseqSamplesheet([run("SRR1")]);
    const lines = csv.split("\n").filter((l) => l.length);
    expect(lines[0]).toBe("sample,fastq_1,fastq_2,control,quant_reading");
    const cells = lines[1].split(",");
    expect(cells).toHaveLength(5);
    expect(cells[3]).toBe(""); // control
    expect(cells[4]).toBe(""); // quant_reading
  });
});

describe("nextflow handoff", () => {
  it("base samplesheet has pipeline-agnostic columns when no metadata is given", () => {
    const csv = toNextflowSamplesheet([run("SRR1")]);
    expect(csv).toContain("run_accession,fastq_1,fastq_2,organism,study_accession,note");
    expect(csv).not.toContain("tissue");
  });
  it("adds sample metadata columns when metadata rows are supplied", () => {
    const csv = toNextflowSamplesheet([run("SRR1")], [
      { run_accession: "SRR1", organism: "Homo sapiens", tissue: "lung", country: "Saudi Arabia", region: "Riyadh", collection_date: "2024-01-15", lat_lon: "24.7136, 46.6753", tax_id: 9606 },
    ]);
    expect(csv).toContain("run_accession,fastq_1,fastq_2,organism,study_accession,country,region,host,tissue,collection_date,lat_lon,tax_id,note");
    expect(csv).toContain('"24.7136, 46.6753"'); // comma in lat_lon -> CSV-quoted
    expect(csv).toContain("lung");
    expect(csv).toContain("Riyadh");
  });
});
