"use client";
import { useEffect, useState } from "react";

/** Table density preference (audit item 13), persisted + event-synced like
 *  the collection store. */
export type Density = "comfortable" | "compact";
const KEY = "***";
export const DENSITY_EVENT = "ksadb:density";

export function loadDensity(): Density {
  if (typeof window === "undefined") return "comfortable";
  return window.localStorage.getItem(KEY) === "compact" ? "compact" : "comfortable";
}
export function saveDensity(d: Density): void {
  window.localStorage.setItem(KEY, d);
  window.dispatchEvent(new Event(DENSITY_EVENT));
}
export function useDensity(): [Density, (d: Density) => void] {
  const [density, setDensityState] = useState<Density>(loadDensity);
  useEffect(() => {
    const read = () => setDensityState(loadDensity());
    read();
    window.addEventListener(DENSITY_EVENT, read);
    window.addEventListener("storage", read);
    return () => {
      window.removeEventListener(DENSITY_EVENT, read);
      window.removeEventListener("storage", read);
    };
  }, []);
  return [density, saveDensity];
}