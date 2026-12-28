"use client";

// Curation console — the review surface for predicted institution mappings.
//
// Curators work the queue: approve a proposed canonical (covering every raw
// variant), reject it, or edit the name before approving. Unmapped names get
// mapped by hand or confirmed to stay raw. When the curation API is
// configured, the console loads live state and decisions save straight to
// the server (R2 overlay + append-only patch ledger); otherwise everything
// stages in this browser and exports as a patch file. Either way the
// center-name map is never edited here — corrections travel as patches
// with provenance.

import { useEffect, useMemo, useRef, useState } from "react";

import mapJson from "@/sync/curation/center-name-map.json";
import {
  buildGroups,
  buildPatch,
  clearSession,
  countByKind,
  groupDecisions,
  loadSession,
  saveSession,
  type CenterNameMap,
  type Decision,
  type DecisionKind,
  type ReviewGroup,
} from "@/lib/curate";

const MAP = mapJson as unknown as CenterNameMap;
const MAP_BASE = {
  generated_at: MAP._meta.generated_at,
  entries: Object.keys(MAP.center_names).length,
};

type Tab = "predicted" | "unmapped" | "decided";
type Mode = "boot" | "login" | "live" | "offline";
type SaveStatus = "idle" | "pending" | "saving" | "saved" | "error";

/** Shape of GET /api/curate/state */
interface CurateState {
  map: CenterNameMap;
  source: "base" | "overlay";
  overlay_stale: boolean;
  overlay: { generated_at?: string } | null;
  patches: { key: string; size: number; uploaded: string }[];
  stats: { total: number; curated: number; predicted: number; unmapped: number; saudi: number };
  base: { generated_at: string; entries: number };
  user: string;
}

const KIND_COLOR: Record<DecisionKind, string> = {
  approved: "var(--accent)",
  rejected: "var(--danger)",
  edited: "var(--sunset)",
  mapped: "var(--info)",
};

function KindBadge({ kind }: { kind: DecisionKind }) {
  return (
    <span
      className="badge"
      style={{
        color: KIND_COLOR[kind],
        borderColor: "color-mix(in srgb, " + KIND_COLOR[kind] + " 45%, transparent)",
        background: "color-mix(in srgb, " + KIND_COLOR[kind] + " 12%, transparent)",
      }}
    >
      {kind}
    </span>
  );
}

export function CurateConsole() {
  const [mode, setMode] = useState<Mode>("boot");
  const [liveMap, setLiveMap] = useState<CenterNameMap | null>(null);
  const [sessionUser, setSessionUser] = useState<string | null>(null);
  const [serverInfo, setServerInfo] = useState<CurateState | null>(null);
  const [saveStatus, setSaveStatus] = useState<SaveStatus>("idle");
  const [savedAt, setSavedAt] = useState<string | null>(null);

  const activeMap = liveMap ?? MAP;
  const predictedGroups = useMemo(() => buildGroups(activeMap, "predicted"), [activeMap]);
  const unmappedGroups = useMemo(() => buildGroups(activeMap, "unmapped"), [activeMap]);
  const predictedKeySet = useMemo(
    () =>
      new Set(
        Object.entries(activeMap.center_names)
          .filter(([, v]) => v.state === "predicted")
          .map(([k]) => k),
      ),
    [activeMap],
  );

  const [tab, setTab] = useState<Tab>("predicted");
  const [decisions, setDecisions] = useState<Record<string, Decision>>({});
  const [curator, setCurator] = useState("");
  const [loaded, setLoaded] = useState(false);
  const [staleBase, setStaleBase] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [saudiOnly, setSaudiOnly] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [editMode, setEditMode] = useState(false);
  const [editCanon, setEditCanon] = useState("");
  const [note, setNote] = useState("");
  const [flagSaudi, setFlagSaudi] = useState(false);
  const [flagInst, setFlagInst] = useState(true);
  const [msg, setMsg] = useState<{ text: string; kind: "ok" | "warn" } | null>(null);

  const historyRef = useRef<{ label: string; keys: string[] }[]>([]);
  const fileRef = useRef<HTMLInputElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const canonRef = useRef<HTMLInputElement>(null);

  // ── session load / persist ──────────────────────────────────────────
  useEffect(() => {
    const s = loadSession();
    if (s) {
      setDecisions(s.decisions);
      setCurator(s.curator ?? "");
      if (s.base && s.base.generated_at !== MAP_BASE.generated_at) {
        setStaleBase(s.base.generated_at);
      }
    }
    setLoaded(true);
  }, []);

  useEffect(() => {
    if (!loaded) return;
    saveSession({
      curator: curator.trim() || null,
      base: MAP_BASE,
      decisions,
      updatedAt: new Date().toISOString(),
    });
  }, [decisions, curator, loaded]);

  // ── live curation API ───────────────────────────────────────────────
  const decisionsRef = useRef(decisions);
  decisionsRef.current = decisions;
  const curatorRef = useRef(curator);
  curatorRef.current = curator;
  const activeMapRef = useRef(activeMap);
  activeMapRef.current = activeMap;
  const saveTimerRef = useRef<number | null>(null);

  const loadState = async (): Promise<CurateState | null> => {
    try {
      const res = await fetch("/api/curate/state", { cache: "no-store" });
      if (res.status === 401) {
        setMode("login");
        return null;
      }
      if (!res.ok) throw new Error(`state fetch failed (${res.status})`);
      const body = (await res.json()) as CurateState;
      setLiveMap(body.map);
      setServerInfo(body);
      return body;
    } catch (e) {
      setMsg({
        text: `Live state unavailable: ${e instanceof Error ? e.message : String(e)}`,
        kind: "warn",
      });
      return null;
    }
  };

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch("/api/curate/session", { cache: "no-store" });
        if (cancelled) return;
        if (res.status === 404) {
          setMode("offline");
          return;
        }
        if (!res.ok) throw new Error(`session check failed (${res.status})`);
        const body = (await res.json()) as { authed?: boolean; user?: string | null };
        if (body.authed) {
          setSessionUser(body.user ?? null);
          setMode("live");
          await loadState();
        } else {
          setMode("login");
        }
      } catch {
        if (!cancelled) setMode("offline");
      }
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const saveNow = async () => {
    setSaveStatus("saving");
    try {
      const patch = buildPatch(
        activeMapRef.current,
        decisionsRef.current,
        curatorRef.current.trim() || sessionUser || null,
        new Date().toISOString(),
      );
      const res = await fetch("/api/curate/save", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(patch),
      });
      if (res.status === 401) {
        setMode("login");
        setSaveStatus("idle");
        return;
      }
      const body = (await res.json()) as {
        ok?: boolean;
        error?: string;
        message?: string;
        base_drift?: boolean;
        patch_base_generated_at?: string | null;
      };
      if (!res.ok || !body.ok) {
        throw new Error(body.message ?? body.error ?? `save failed (${res.status})`);
      }
      setSaveStatus("saved");
      setSavedAt(new Date().toISOString());
      if (body.base_drift && body.patch_base_generated_at) {
        setStaleBase(body.patch_base_generated_at);
      }
      await loadState();
    } catch (e) {
      setSaveStatus("error");
      setMsg({
        text: `Save failed: ${e instanceof Error ? e.message : String(e)}`,
        kind: "warn",
      });
    }
  };

  // decisions change → debounce a save 2s after the last action
  useEffect(() => {
    if (mode !== "live") return;
    if (!Object.keys(decisions).length) return;
    setSaveStatus((s) => (s === "saving" ? s : "pending"));
    if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current);
    saveTimerRef.current = window.setTimeout(() => {
      void saveNow();
    }, 2000);
    return () => {
      if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [decisions, mode]);

  const logout = async () => {
    try {
      await fetch("/api/curate/logout", { method: "POST" });
    } catch {
      // best effort — the client state below is what matters
    }
    setMode("login");
    setLiveMap(null);
    setServerInfo(null);
    setSessionUser(null);
    setSaveStatus("idle");
  };

  // ── derived views ────────────────────────────────────────────────────
  const activeGroups = tab === "predicted" ? predictedGroups : tab === "unmapped" ? unmappedGroups : [];

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return activeGroups.filter((g) => {
      if (saudiOnly && !g.is_saudi) return false;
      if (!q) return true;
      if (g.id.toLowerCase().includes(q)) return true;
      return g.keys.some((k) => k.toLowerCase().includes(q));
    });
  }, [activeGroups, query, saudiOnly]);

  const selected = useMemo(
    () => filtered.find((g) => g.id === selectedId) ?? null,
    [filtered, selectedId],
  );

  const decidedList = useMemo(
    () =>
      Object.values(decisions).sort((a, b) => b.decided_at.localeCompare(a.decided_at)),
    [decisions],
  );

  const progress = useMemo(() => {
    let predDecided = 0;
    let predGroupsDone = 0;
    let unmappedDecided = 0;
    for (const k of predictedKeySet) if (decisions[k]) predDecided += 1;
    for (const g of predictedGroups) {
      if (g.keys.some((k) => decisions[k])) predGroupsDone += 1;
    }
    for (const g of unmappedGroups) {
      if (g.keys.some((k) => decisions[k])) unmappedDecided += 1;
    }
    return { predDecided, predGroupsDone, unmappedDecided };
  }, [decisions, predictedKeySet, predictedGroups, unmappedGroups]);

  const kinds = useMemo(() => countByKind(decisions), [decisions]);

  // keep the selection valid: auto-open the first group of the active tab
  // (also recovers after filtering away the current selection)
  useEffect(() => {
    if (tab === "decided") return;
    if (!filtered.some((g) => g.id === selectedId)) {
      setSelectedId(filtered.length ? filtered[0].id : null);
    }
  }, [tab, filtered, selectedId]);

  // reset per-group form state when the selection changes
  useEffect(() => {
    const g =
      (tab === "predicted" ? predictedGroups : tab === "unmapped" ? unmappedGroups : [])
        .find((x) => x.id === selectedId) ?? null;
    setEditMode(false);
    setEditCanon(g?.canonical ?? "");
    setNote("");
    setFlagSaudi(g?.is_saudi ?? false);
    setFlagInst(g?.is_institution ?? true);
  }, [selectedId, tab, predictedGroups, unmappedGroups]);

  // ── actions ──────────────────────────────────────────────────────────
  const applyDecisions = (ds: Decision[], label: string) => {
    setDecisions((prev) => {
      const next = { ...prev };
      for (const d of ds) next[d.center_name] = d;
      return next;
    });
    historyRef.current.push({ label, keys: ds.map((d) => d.center_name) });
    if (historyRef.current.length > 300) historyRef.current.shift();
  };

  const advance = (justKeys: string[]) => {
    const done = new Set(justKeys);
    const open = (g: ReviewGroup) => !g.keys.some((k) => decisions[k] || done.has(k));
    const idx = filtered.findIndex((g) => g.id === selectedId);
    for (let i = idx + 1; i < filtered.length; i += 1) {
      if (open(filtered[i])) return setSelectedId(filtered[i].id);
    }
    for (const g of filtered) {
      if (open(g)) return setSelectedId(g.id);
    }
  };

  const approve = () => {
    if (!selected) return;
    if (tab === "unmapped") {
      const canonical = editCanon.trim();
      if (!canonical) {
        setMsg({ text: "Type a canonical name before mapping", kind: "warn" });
        canonRef.current?.focus();
        return;
      }
      const ds = groupDecisions(
        selected,
        "mapped",
        { canonical, is_saudi: flagSaudi, is_institution: flagInst, note: note.trim() || undefined },
        new Date().toISOString(),
      );
      applyDecisions(ds, `map ${selected.id}`);
      setMsg({ text: `Mapped ${selected.id} → ${canonical}`, kind: "ok" });
      advance(ds.map((d) => d.center_name));
      return;
    }
    const kind: DecisionKind = editMode ? "edited" : "approved";
    const canonical = editMode ? (editCanon.trim() || selected.canonical) : selected.canonical;
    const ds = groupDecisions(
      selected,
      kind,
      { canonical, is_saudi: flagSaudi, is_institution: flagInst, note: note.trim() || undefined },
      new Date().toISOString(),
    );
    applyDecisions(ds, `${kind} ${selected.id}`);
    setMsg({
      text: `${kind === "edited" ? "Approved with edited name" : "Approved"}: ${canonical} (${ds.length} variant${ds.length > 1 ? "s" : ""})`,
      kind: "ok",
    });
    advance(ds.map((d) => d.center_name));
  };

  const reject = () => {
    if (!selected) return;
    const isUnmapped = tab === "unmapped";
    const ds = groupDecisions(
      selected,
      "rejected",
      {
        canonical: null,
        is_saudi: flagSaudi,
        is_institution: flagInst,
        note: note.trim() || (isUnmapped ? "confirmed: stays unmapped" : undefined),
      },
      new Date().toISOString(),
    );
    applyDecisions(ds, `reject ${selected.id}`);
    setMsg({
      text: isUnmapped
        ? `Left ${ds.length} name(s) unmapped`
        : `Rejected: ${selected.id} (${ds.length} variant${ds.length > 1 ? "s" : ""})`,
      kind: "ok",
    });
    advance(ds.map((d) => d.center_name));
  };

  const undo = () => {
    const last = historyRef.current.pop();
    if (!last) {
      setMsg({ text: "Nothing to undo", kind: "warn" });
      return;
    }
    setDecisions((prev) => {
      const next = { ...prev };
      for (const k of last.keys) delete next[k];
      return next;
    });
    setMsg({ text: `Undid: ${last.label}`, kind: "ok" });
  };

  const removeDecision = (centerName: string) => {
    setDecisions((prev) => {
      const next = { ...prev };
      delete next[centerName];
      return next;
    });
    setMsg({ text: `Removed decision for ${centerName}`, kind: "ok" });
  };

  const exportPatch = () => {
    const n = Object.keys(decisions).length;
    if (!n) {
      setMsg({ text: "No decisions staged yet", kind: "warn" });
      return;
    }
    const patch = buildPatch(activeMap, decisions, curator, new Date().toISOString());
    const blob = new Blob([JSON.stringify(patch, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `curation-decisions-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    setMsg({ text: `Exported ${n} decisions as a patch file`, kind: "ok" });
  };

  const importPatch = (file: File) => {
    file
      .text()
      .then((txt) => {
        const p = JSON.parse(txt) as {
          schema?: string;
          curator?: string;
          decisions?: Decision[];
        };
        if (p.schema !== "ksadb-curation-decisions/v1" || !Array.isArray(p.decisions)) {
          throw new Error("not a ksadb-curation-decisions/v1 patch");
        }
        const next = { ...decisions };
        let applied = 0;
        let skipped = 0;
        for (const d of p.decisions) {
          if (!d || typeof d.center_name !== "string" || !(d.center_name in activeMap.center_names)) {
            skipped += 1;
            continue;
          }
          next[d.center_name] = d;
          applied += 1;
        }
        setDecisions(next);
        if (p.curator && !curator.trim()) setCurator(p.curator);
        setMsg({
          text: `Imported ${applied} decision${applied === 1 ? "" : "s"}${skipped ? ` · skipped ${skipped} stale` : ""}`,
          kind: skipped ? "warn" : "ok",
        });
      })
      .catch((e: unknown) =>
        setMsg({ text: `Import failed: ${e instanceof Error ? e.message : String(e)}`, kind: "warn" }),
      );
  };

  const resetSession = () => {
    if (!window.confirm("Clear all staged decisions in this browser? Export first if you need them.")) return;
    historyRef.current = [];
    setDecisions({});
    clearSession();
    setMsg({ text: "Session cleared", kind: "ok" });
  };

  // ── keyboard ─────────────────────────────────────────────────────────
  const move = (delta: number) => {
    if (!filtered.length) return;
    const idx = filtered.findIndex((g) => g.id === selectedId);
    const next = idx === -1 ? 0 : Math.min(filtered.length - 1, Math.max(0, idx + delta));
    setSelectedId(filtered[next].id);
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      const typing =
        !!t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable);
      if (typing) {
        if (e.key === "Escape") (t as HTMLInputElement).blur();
        return;
      }
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      switch (e.key) {
        case "j":
        case "ArrowDown":
          e.preventDefault();
          move(1);
          break;
        case "k":
        case "ArrowUp":
          e.preventDefault();
          move(-1);
          break;
        case "a":
          approve();
          break;
        case "r":
          reject();
          break;
        case "e":
          if (tab === "predicted" && selected) {
            setEditMode(true);
            setEditCanon(selected.canonical ?? "");
            setTimeout(() => canonRef.current?.focus(), 0);
          }
          break;
        case "u":
          undo();
          break;
        case "/":
          e.preventDefault();
          searchRef.current?.focus();
          break;
        case "1":
          setTab("predicted");
          break;
        case "2":
          setTab("unmapped");
          break;
        case "3":
          setTab("decided");
          break;
        default:
          break;
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  // ── render pieces ────────────────────────────────────────────────────
  const groupDecisionBadge = (g: ReviewGroup) => {
    const d = g.keys.map((k) => decisions[k]).find(Boolean);
    return d ? <KindBadge kind={d.decision} /> : null;
  };

  const listRow = (g: ReviewGroup) => {
    const isSel = g.id === selectedId;
    const decidedCount = g.keys.filter((k) => decisions[k]).length;
    return (
      <button
        key={g.id}
        onClick={() => setSelectedId(g.id)}
        className="w-full rounded border px-3 py-2 text-left transition-colors"
        style={{
          background: isSel ? "var(--surface-2)" : "transparent",
          borderColor: isSel ? "color-mix(in srgb, var(--accent) 45%, var(--border))" : "transparent",
        }}
      >
        <div className="flex items-center justify-between gap-2">
          <span className="truncate text-sm font-medium" title={g.canonical ?? g.id}>
            {g.canonical ?? g.id}
          </span>
          <span className="flex shrink-0 items-center gap-1.5">
            {groupDecisionBadge(g)}
            <span className="badge">{g.keys.length}</span>
          </span>
        </div>
        <div className="mt-0.5 flex items-center gap-2 text-[11px] text-[var(--text-dim)]">
          {g.is_saudi && <span className="text-[var(--accent)]">KSA</span>}
          {g.non_institution > 0 && (
            <span className="text-[var(--sunset)]">{g.non_institution} non-inst</span>
          )}
          {decidedCount > 0 && decidedCount < g.keys.length && (
            <span>
              {decidedCount}/{g.keys.length} decided
            </span>
          )}
          {!g.canonical && (
            <span className="mono truncate">
              {g.sample.slice(0, 2).join(", ")}
              {g.keys.length > 2 ? " …" : ""}
            </span>
          )}
        </div>
      </button>
    );
  };

  const pct = progress.predGroupsDone + progress.unmappedDecided;
  const totalUnits = predictedGroups.length + unmappedGroups.length;
  const shownBase = mode === "live" && serverInfo ? serverInfo.base : MAP_BASE;

  if (mode === "boot") {
    return (
      <div className="card py-10 text-center text-sm text-[var(--text-dim)]">
        Checking curation session…
      </div>
    );
  }

  if (mode === "login") {
    return (
      <LoginCard
        onAuthed={(user) => {
          setSessionUser(user);
          setCurator((c) => (c.trim() ? c : user));
          setMode("live");
          void loadState();
        }}
      />
    );
  }

  return (
    <div className="space-y-4">
      {/* header */}
      <header className="card flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold">Curation console</h1>
          <p className="mt-0.5 text-xs text-[var(--text-dim)]">
            Snapshot {shownBase.generated_at.slice(0, 10)} · {shownBase.entries} center names ·{" "}
            {predictedGroups.length} predicted groups · {unmappedGroups.length} unmapped
            {mode === "live" && serverInfo && (
              <span className="ml-2">
                · {serverInfo.source === "overlay" ? "live overlay" : "base map"}
              </span>
            )}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {mode === "live" && (
            <SaveBadge status={saveStatus} savedAt={savedAt} onRetry={() => void saveNow()} />
          )}
          <input
            className="input w-44"
            placeholder="Curator name"
            value={curator}
            onChange={(e) => setCurator(e.target.value)}
          />
          <button className="btn" onClick={() => fileRef.current?.click()}>
            Import patch
          </button>
          <input
            ref={fileRef}
            type="file"
            accept="application/json,.json"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) importPatch(f);
              e.target.value = "";
            }}
          />
          <button className="btn" onClick={exportPatch}>
            Export decisions
          </button>
          <button className="btn" onClick={resetSession}>
            Reset
          </button>
          {mode === "live" && (
            <button
              className="btn"
              onClick={logout}
              title={`Signed in as ${sessionUser ?? "admin"}`}
            >
              Sign out
            </button>
          )}
        </div>
      </header>

      {mode === "offline" && (
        <div className="card text-xs" style={{ borderColor: "var(--sunset)" }}>
          <span className="text-[var(--sunset)]">
            Curation API not configured on this deployment — local mode. Decisions stage in this
            browser; export a patch for a maintainer to apply.
          </span>
        </div>
      )}

      {mode === "live" && serverInfo?.overlay_stale && (
        <div className="card text-xs" style={{ borderColor: "var(--sunset)" }}>
          <span className="text-[var(--sunset)]">
            The saved overlay was derived from an older map snapshot, so the console shows the
            current base map. Any new decision re-derives the overlay on the new base.
          </span>
        </div>
      )}

      {staleBase && (
        <div className="card text-xs" style={{ borderColor: "var(--sunset)" }}>
          <span className="text-[var(--sunset)]">
            Staged decisions were made against snapshot {staleBase.slice(0, 10)}; the bundled map
            is {MAP_BASE.generated_at.slice(0, 10)}. Decisions still apply where the center names
            match — re-check anything exported before this snapshot.
          </span>
        </div>
      )}

      {/* progress */}
      <div className="card space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--text-dim)]">
          <span>
            Reviewed {pct} of {totalUnits} review units · {progress.predDecided}/
            {progress.predGroupsDone >= 0 ? predictedKeySet.size : 0} predicted variants decided ·{" "}
            {progress.unmappedDecided}/{unmappedGroups.length} unmapped
          </span>
          <span className="flex items-center gap-2">
            {kinds.approved > 0 && <span style={{ color: "var(--accent)" }}>{kinds.approved} approved</span>}
            {kinds.edited > 0 && <span style={{ color: "var(--sunset)" }}>{kinds.edited} edited</span>}
            {kinds.mapped > 0 && <span style={{ color: "var(--info)" }}>{kinds.mapped} mapped</span>}
            {kinds.rejected > 0 && <span style={{ color: "var(--danger)" }}>{kinds.rejected} rejected</span>}
          </span>
        </div>
        <div
          className="h-1.5 w-full overflow-hidden rounded"
          style={{ background: "var(--surface-2)" }}
        >
          <div
            className="h-full rounded transition-all"
            style={{
              width: `${totalUnits ? Math.round((pct / totalUnits) * 100) : 0}%`,
              background: "var(--accent)",
            }}
          />
        </div>
        {msg && (
          <p
            className="text-xs"
            style={{ color: msg.kind === "ok" ? "var(--accent)" : "var(--sunset)" }}
          >
            {msg.text}
          </p>
        )}
      </div>

      {/* tabs */}
      <div className="flex items-center gap-1">
        {(
          [
            ["predicted", `Predicted · ${predictedGroups.length}`],
            ["unmapped", `Unmapped · ${unmappedGroups.length}`],
            ["decided", `Decided · ${decidedList.length}`],
          ] as [Tab, string][]
        ).map(([t, label], i) => (
          <button
            key={t}
            onClick={() => setTab(t)}
            className="rounded px-3 py-1.5 text-sm"
            style={{
              background: tab === t ? "var(--accent-dim)" : "transparent",
              color: tab === t ? "var(--accent)" : "var(--text-dim)",
              fontWeight: tab === t ? 600 : 400,
            }}
          >
            {label} <span className="text-[10px] opacity-60">{i + 1}</span>
          </button>
        ))}
        <div className="ml-auto flex items-center gap-2">
          <label className="flex items-center gap-1.5 text-xs text-[var(--text-dim)]">
            <input
              type="checkbox"
              checked={saudiOnly}
              onChange={(e) => setSaudiOnly(e.target.checked)}
            />
            KSA only
          </label>
          <input
            ref={searchRef}
            className="input w-56"
            placeholder="Search name or variant  ( / )"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
      </div>

      {/* body */}
      {tab === "decided" ? (
        <div className="card divide-y" style={{ borderColor: "var(--border)" }}>
          {decidedList.length === 0 && (
            <p className="py-6 text-center text-sm text-[var(--text-dim)]">
              No decisions staged yet. Approve, reject, or edit predictions in the queue and they
              appear here with full provenance.
            </p>
          )}
          {decidedList.map((d) => (
            <div key={d.center_name} className="flex items-center gap-3 py-2 text-sm">
              <span className="mono w-44 shrink-0 truncate" title={d.center_name}>
                {d.center_name}
              </span>
              <KindBadge kind={d.decision} />
              <span className="min-w-0 flex-1 truncate">
                {d.canonical ?? <span className="text-[var(--text-dim)]">—</span>}
                {d.note && (
                  <span className="ml-2 text-xs text-[var(--text-dim)]">· {d.note}</span>
                )}
              </span>
              <span className="shrink-0 text-[11px] text-[var(--text-dim)]">
                {d.decided_at.slice(0, 16).replace("T", " ")}
              </span>
              <button
                className="btn px-2 py-1 text-xs"
                onClick={() => removeDecision(d.center_name)}
              >
                remove
              </button>
            </div>
          ))}
          {mode === "live" && serverInfo && (
            <div
              className="flex flex-wrap items-center gap-2 px-3 py-2 text-[11px] text-[var(--text-dim)]"
              style={{ borderTop: "1px solid var(--border)" }}
            >
              <span>
                Server: {serverInfo.patches.length} patch{serverInfo.patches.length === 1 ? "" : "s"} on file
              </span>
              <span>·</span>
              <span>
                {serverInfo.stats.curated} curated / {serverInfo.stats.predicted} predicted /{" "}
                {serverInfo.stats.unmapped} unmapped
              </span>
              {serverInfo.overlay?.generated_at && (
                <>
                  <span>·</span>
                  <span>
                    overlay {serverInfo.overlay.generated_at.slice(0, 16).replace("T", " ")} UTC
                  </span>
                </>
              )}
            </div>
          )}
        </div>
      ) : (
        <div className="grid gap-4 lg:grid-cols-[340px_1fr]">
          {/* queue list */}
          <div className="card max-h-[62vh] overflow-y-auto p-2">
            <div className="space-y-1">
              {filtered.length === 0 && (
                <p className="px-2 py-6 text-center text-sm text-[var(--text-dim)]">
                  {activeGroups.length === 0
                    ? mode === "live"
                      ? "Queue clear — every group has a decision and is saved."
                      : "Queue clear — every group has a decision. Export to hand it off."
                    : "No matches for this filter."}
                </p>
              )}
              {filtered.map(listRow)}
            </div>
          </div>

          {/* detail pane */}
          <div className="card">
            {!selected ? (
              <p className="py-10 text-center text-sm text-[var(--text-dim)]">
                Select a group to review.
              </p>
            ) : (
              <div className="space-y-4">
                <div>
                  <div className="text-[11px] font-medium uppercase tracking-wide text-[var(--text-dim)]">
                    {tab === "unmapped" ? "Unmapped center name — map by hand" : "Proposed canonical institution"}
                  </div>
                  {tab === "unmapped" || editMode ? (
                    <input
                      ref={canonRef}
                      className="input mt-1 w-full text-base font-semibold"
                      value={editCanon}
                      placeholder="Canonical institution name"
                      onChange={(e) => setEditCanon(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          approve();
                          (e.target as HTMLInputElement).blur();
                        }
                      }}
                      autoFocus={tab === "unmapped"}
                    />
                  ) : (
                    <div className="mt-1 text-lg font-semibold">{selected.canonical}</div>
                  )}
                  {editMode && tab === "predicted" && (
                    <p className="mt-1 text-[11px] text-[var(--sunset)]">
                      Editing name — Enter approves with the edited name, Esc cancels.
                    </p>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-1.5 text-xs">
                  <span className="badge">{selected.keys.length} variants</span>
                  {selected.is_saudi && (
                    <span className="badge badge-accent">Saudi-linked</span>
                  )}
                  {selected.entries[0]?.entry.state === "predicted" &&
                   selected.entries[0]?.entry.confidence != null && (
                    <span
                      className={
                        selected.entries[0].entry.confidence < 0.6
                          ? "badge badge-warn"
                          : "badge"
                      }
                      title="Model confidence for this prediction"
                    >
                      confidence {selected.entries[0].entry.confidence.toFixed(2)}
                      {selected.entries[0].entry.confidence < 0.6 ? " · low" : ""}
                    </span>
                  )}
                  {selected.non_institution > 0 && (
                    <span className="badge badge-warn">
                      {selected.non_institution} non-institutional variant
                      {selected.non_institution > 1 ? "s" : ""}
                    </span>
                  )}
                  {Object.entries(decisions)
                    .filter(([k]) => selected.keys.includes(k))
                    .slice(0, 1)
                    .map(([, d]) => (
                      <span key="cur" className="badge">
                        current: <KindBadgeInline kind={d.decision} />
                      </span>
                    ))}
                </div>

                {/* variants */}
                <div>
                  <div className="mb-1 text-[11px] font-medium uppercase tracking-wide text-[var(--text-dim)]">
                    Raw center names covered
                  </div>
                  <div
                    className="mono max-h-44 overflow-y-auto rounded border p-2 text-xs leading-5"
                    style={{ borderColor: "var(--border)", background: "var(--surface-2)" }}
                  >
                    {selected.keys.map((k) => (
                      <div key={k} className="flex items-center justify-between gap-2">
                        <span className="truncate">{k}</span>
                        {decisions[k] && <KindBadge kind={decisions[k].decision} />}
                      </div>
                    ))}
                  </div>
                </div>

                {/* flags + note */}
                <div className="flex flex-wrap items-center gap-3 text-xs">
                  <label className="flex items-center gap-1.5">
                    <input
                      type="checkbox"
                      checked={flagSaudi}
                      onChange={(e) => setFlagSaudi(e.target.checked)}
                    />
                    is_saudi
                  </label>
                  <label className="flex items-center gap-1.5">
                    <input
                      type="checkbox"
                      checked={flagInst}
                      onChange={(e) => setFlagInst(e.target.checked)}
                    />
                    is_institution
                  </label>
                  <input
                    className="input min-w-56 flex-1"
                    placeholder="Note (optional, kept with the decision)"
                    value={note}
                    onChange={(e) => setNote(e.target.value)}
                  />
                </div>

                {/* actions */}
                <div className="flex flex-wrap items-center gap-2">
                  {tab === "unmapped" ? (
                    <>
                      <button className="btn-accent" onClick={approve}>
                        Map &amp; approve <Kbd>a</Kbd>
                      </button>
                      <button className="btn" onClick={reject}>
                        Leave unmapped <Kbd>r</Kbd>
                      </button>
                    </>
                  ) : (
                    <>
                      <button className="btn-accent" onClick={approve}>
                        {editMode ? "Approve edited name" : "Approve"}{" "}
                        <Kbd>a</Kbd>
                      </button>
                      <button className="btn" onClick={reject}>
                        Reject <Kbd>r</Kbd>
                      </button>
                      {!editMode && (
                        <button
                          className="btn"
                          onClick={() => {
                            setEditMode(true);
                            setEditCanon(selected.canonical ?? "");
                            setTimeout(() => canonRef.current?.focus(), 0);
                          }}
                        >
                          Edit name <Kbd>e</Kbd>
                        </button>
                      )}
                      {editMode && (
                        <button className="btn" onClick={() => setEditMode(false)}>
                          Cancel edit
                        </button>
                      )}
                    </>
                  )}
                  <button className="btn ml-auto" onClick={undo}>
                    Undo <Kbd>u</Kbd>
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* footer */}
      <p className="text-[11px] text-[var(--text-dim)]">
        j/k navigate · a approve · r reject · e edit name · u undo · / search · 1–3 tabs.
        {mode === "live"
          ? "Decisions save to the server automatically; every save is recorded as a ksadb-curation-decisions/v1 patch in the ledger. The map itself is never edited here."
          : "Decisions are staged in this browser and exported as a ksadb-curation-decisions/v1 patch — the map itself is never edited here; a maintainer applies exported patches."}
      </p>
    </div>
  );
}

function Kbd({ children }: { children: string }) {
  return (
    <kbd
      className="ml-1 rounded border px-1 text-[10px] font-normal"
      style={{
        borderColor: "var(--border-strong)",
        color: "var(--text-dim)",
        background: "var(--surface)",
      }}
    >
      {children}
    </kbd>
  );
}

function KindBadgeInline({ kind }: { kind: DecisionKind }) {
  return (
    <span className="font-medium" style={{ color: KIND_COLOR[kind] }}>
      {kind}
    </span>
  );
}

function SaveBadge({
  status,
  savedAt,
  onRetry,
}: {
  status: SaveStatus;
  savedAt: string | null;
  onRetry: () => void;
}) {
  const label =
    status === "saving"
      ? "Saving…"
      : status === "pending"
        ? "Unsaved changes"
        : status === "error"
          ? "Save failed · retry"
          : savedAt
            ? `Saved ${savedAt.slice(11, 16)} UTC`
            : "Live";
  const color =
    status === "error"
      ? "var(--danger)"
      : status === "saved"
        ? "var(--accent)"
        : status === "saving" || status === "pending"
          ? "var(--sunset)"
          : "var(--text-dim)";
  return (
    <button
      className="badge cursor-pointer"
      style={{ color, borderColor: `color-mix(in srgb, ${color} 45%, transparent)` }}
      onClick={onRetry}
      title="Click to save now"
    >
      {label}
    </button>
  );
}

function LoginCard({ onAuthed }: { onAuthed: (user: string) => void }) {
  const [user, setUser] = useState("");
  const [pass, setPass] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    if (!user.trim() || !pass) {
      setErr("User and password are required.");
      return;
    }
    setBusy(true);
    setErr(null);
    try {
      const res = await fetch("/api/curate/login", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ user: user.trim(), pass }),
      });
      const body = (await res.json()) as { ok?: boolean; user?: string; error?: string };
      if (res.status === 404) {
        setErr(
          "The curation API is not configured on this deployment (CURATE_USER / CURATE_PASS env vars are unset).",
        );
        return;
      }
      if (!res.ok || !body.ok) {
        setErr(res.status === 401 ? "Invalid user or password." : body.error ?? "Login failed.");
        return;
      }
      onAuthed(body.user ?? user.trim());
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="card mx-auto max-w-sm space-y-3 py-8">
      <div>
        <h1 className="text-lg font-bold">Curation sign-in</h1>
        <p className="mt-1 text-xs text-[var(--text-dim)]">
          Admin credentials for the KSADB curation console.
        </p>
      </div>
      <input
        className="input w-full"
        placeholder="User"
        autoComplete="username"
        value={user}
        onChange={(e) => setUser(e.target.value)}
        onKeyDown={(e) => e.key === "Enter" && void submit()}
      />
      <input
        className="input w-full"
        type="password"
        placeholder="Password"
        autoComplete="current-password"
        value={pass}
        onChange={(e) => setPass(e.target.value)}
        onKeyDown={(e) => e.key === "Enter" && void submit()}
      />
      {err && (
        <p className="text-xs" style={{ color: "var(--danger)" }}>
          {err}
        </p>
      )}
      <button className="btn-accent w-full" onClick={() => void submit()} disabled={busy}>
        {busy ? "Signing in…" : "Sign in"}
      </button>
    </div>
  );
}