"use client";
import { useEffect, useState } from "react";

export interface CollectionItem {
  accession: string;
  type: "run";
  fastq_ftp: string | null;
  fastq_md5: string | null;
  fastq_bytes: number;
  organism: string | null;
  country: string | null;
  /** Study context for group-by-study + replicate detection. Optional:
   *  items added before this field existed land in the ungrouped bucket. */
  study_accession?: string | null;
  study_title?: string | null;
  /** Free-text note set on the collection page (audit item 9). */
  note?: string;
  /** ENA library_strategy (AMPLICON, WGS, RNA-Seq, ...). Drives the
   *  amplicon-export hint; optional so older saved collections load fine. */
  library_strategy?: string | null;
}
const KEY = "ksadb-collection-v2";

/** Fired by saveCollection so the nav badge and any other surface react to
 *  changes made on other pages without a shared store. */
export const COLLECTION_EVENT = "ksadb:collection";

export function loadCollection(): CollectionItem[] {
  if (typeof window === "undefined") return [];
  try { return JSON.parse(window.localStorage.getItem(KEY) ?? "[]"); } catch { return []; }
}
export function saveCollection(items: CollectionItem[]): void {
  window.localStorage.setItem(KEY, JSON.stringify(items));
  window.dispatchEvent(new Event(COLLECTION_EVENT));
}
export function toggleItem(items: CollectionItem[], item: CollectionItem): CollectionItem[] {
  return items.some((i) => i.accession === item.accession)
    ? items.filter((i) => i.accession !== item.accession)
    : [...items, item];
}
// Add-only accumulation: append items whose accession is not already present,
// never remove (used by "Add all runs to collection").
export function addItems(items: CollectionItem[], toAdd: CollectionItem[]): CollectionItem[] {
  const present = new Set(items.map((i) => i.accession));
  return [...items, ...toAdd.filter((i) => !present.has(i.accession))];
}
export function collectionBytes(items: CollectionItem[]): number {
  return items.reduce((n, i) => n + (i.fastq_bytes || 0), 0);
}

/**
 * Live collection size for the nav badge (audit item 8). Subscribes to the
 * in-tab event and the cross-tab storage event; renders 0 until hydrated so
 * the static export never mismatches.
 */
export function useCollectionCount(): number {
  const [count, setCount] = useState(0);
  useEffect(() => {
    const read = () => setCount(loadCollection().length);
    read();
    window.addEventListener(COLLECTION_EVENT, read);
    window.addEventListener("storage", read);
    return () => {
      window.removeEventListener(COLLECTION_EVENT, read);
      window.removeEventListener("storage", read);
    };
  }, []);
  return count;
}

/**
 * Named collections (audit item 9): saved selections under user-chosen names,
 * stored alongside the live collection in localStorage. Load replaces the
 * live selection; the JSON manifest exporter/importer moves them between
 * browsers.
 */
export type NamedCollections = Record<string, CollectionItem[]>;
const NAMED_KEY = "ksadb-named-collections-v1";

export function loadNamedCollections(): NamedCollections {
  if (typeof window === "undefined") return {};
  try { return JSON.parse(window.localStorage.getItem(NAMED_KEY) ?? "{}"); } catch { return {}; }
}
export function saveNamedCollections(named: NamedCollections): void {
  window.localStorage.setItem(NAMED_KEY, JSON.stringify(named));
}