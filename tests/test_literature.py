"""Offline tests for the O9 literature-linkage module (no network)."""

import json

import pytest

from sync import literature as lit


PAPER_A = {"pmid": "39223675", "pmcid": "PMC11370318",
           "doi": "10.1186/s40793-024-00610-4",
           "title": "Networking the desert plant microbiome",
           "journal": "Environ Microbiome", "year": 2024}
PAPER_B = {"pmid": "30533920", "pmcid": None, "doi": None,
           "title": "Some paper", "journal": "J Microbes", "year": 2019}


def make_fakes(epmc_results=None, formal=None, citations=None,
              epmc_fail=None):
    """Injectable callables mirroring the module's HTTP seams."""
    def epmc_search(accession):
        if epmc_fail and accession in epmc_fail:
            raise RuntimeError("epmc 500")
        return [dict(p) for p in (epmc_results or {}).get(accession, [])]

    def epmc_by_pmid(pmid):
        for p in (epmc_results or {}).get("__pmid__", []):
            if p.get("pmid") == pmid:
                return dict(p)
        return None

    def elink(accession):
        return list((formal or {}).get(accession, []))

    def citation_count(doi):
        return (citations or {}).get(doi)

    return epmc_search, epmc_by_pmid, elink, citation_count


def build(scope, **kw):
    build_kw = kw.pop("build_kw", {})
    epmc_search, epmc_by_pmid, elink, citation_count = make_fakes(**kw)
    sleeps = []
    return lit.build_publications(
        scope, epmc_search=epmc_search, epmc_by_pmid=epmc_by_pmid,
        elink=elink, citation_count=citation_count,
        sleep=sleeps.append, **build_kw)


SCOPE = {
    "PRJNA1061359": {"title": "Desert plant microbiome",
                     "institution": "KAUST"},
    "PRJEB999": {"title": "No papers here", "institution": "Some Uni"},
}


def test_mention_papers_and_citations():
    out = build(SCOPE,
                epmc_results={"PRJNA1061359": [PAPER_A],
                              "__pmid__": [PAPER_A]},
                citations={"10.1186/s40793-024-00610-4": 29})
    proj = out["projects"]["PRJNA1061359"]
    assert len(proj["papers"]) == 1
    paper = proj["papers"][0]
    assert paper["sources"] == ["mention"]
    assert paper["citations"] == 29
    assert out["linked"] == 1
    assert out["papers_total"] == 1
    assert out["citations_total"] == 29


def test_formal_and_mention_merge_sources():
    # Same paper found via Europe PMC mention AND NCBI formal link.
    out = build(SCOPE,
                epmc_results={"PRJNA1061359": [PAPER_A],
                              "__pmid__": [PAPER_A]},
                formal={"PRJNA1061359": ["39223675"]})
    paper = out["projects"]["PRJNA1061359"]["papers"][0]
    assert sorted(paper["sources"]) == ["formal", "mention"]
    assert len(out["projects"]["PRJNA1061359"]["papers"]) == 1  # deduped


def test_formal_only_pmid_gets_metadata_and_badge():
    out = build(SCOPE,
                epmc_results={"PRJNA1061359": [], "__pmid__": [PAPER_B]},
                formal={"PRJNA1061359": ["30533920"]})
    papers = out["projects"]["PRJNA1061359"]["papers"]
    assert len(papers) == 1
    assert papers[0]["sources"] == ["formal"]
    assert papers[0]["title"] == "Some paper"


def test_no_papers_honest_empty():
    out = build(SCOPE)
    assert out["projects"]["PRJEB999"]["papers"] == []
    assert out["linked"] == 0


def test_epmc_failure_is_failsoft_per_project():
    out = build(SCOPE, epmc_fail={"PRJNA1061359"})
    proj = out["projects"]["PRJNA1061359"]
    assert proj["papers"] == []
    assert "error" in proj
    assert out["projects"]["PRJEB999"]["papers"] == []  # run continued


def test_doi_normalisation_and_dedup_by_doi():
    # Two records with the same DOI in different URL forms → one paper.
    dup = dict(PAPER_A, doi="https://doi.org/10.1186/s40793-024-00610-4")
    out = build(SCOPE, epmc_results={"PRJNA1061359": [PAPER_A, dup],
                                     "__pmid__": [PAPER_A]})
    assert len(out["projects"]["PRJNA1061359"]["papers"]) == 1


def test_limit_caps_accessions():
    out = build(SCOPE, build_kw={"limit": 1})
    assert out["accessions"] == 1


def test_load_project_scope_both_shapes(tmp_path):
    agg = {"KAUST": {"projects": [{"accession": "PRJNA1", "title": "T1"}]}}
    p1 = tmp_path / "agg.json"
    p1.write_text(json.dumps(agg))
    scope = lit.load_project_scope(str(p1))
    assert scope == {"PRJNA1": {"title": "T1", "institution": "KAUST"}}

    flat = [{"accession": "PRJEB2", "title": "T2", "institution": "Uni"}]
    p2 = tmp_path / "flat.json"
    p2.write_text(json.dumps(flat))
    scope2 = lit.load_project_scope(str(p2))
    assert scope2 == {"PRJEB2": {"title": "T2", "institution": "Uni"}}