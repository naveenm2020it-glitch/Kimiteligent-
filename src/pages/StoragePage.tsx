import type { StoredReport } from "@/lib/types";
import { formatBytes, repository } from "@/lib/storage/repository";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

/**
 * Downloaded Reports & Storage Management.
 * Deletion controls are category-separated: original reports, processed cache,
 * analytical results and calendar cache are independent. Clearing processed
 * cache never deletes original reports.
 */
export default function StoragePage() {
  const [reports, setReports] = useState<StoredReport[]>([]);
  const [usage, setUsage] = useState(0);
  const [quota, setQuota] = useState<number | null>(null);
  const [persistent, setPersistent] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [filterYear, setFilterYear] = useState<string>("all");
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const refresh = useCallback(async () => {
    const [reps, stats] = await Promise.all([repository.reports(), repository.stats()]);
    setReports(reps);
    setUsage(stats.usageBytes);
    setQuota(stats.quotaBytes);
    setPersistent(stats.persistent);
  }, []);

  useEffect(() => {
    refresh();
    repository.ensurePersistent().then(setPersistent);
  }, [refresh]);

  const years = useMemo(() => [...new Set(reports.map((r) => r.tradingDate.slice(0, 4)))].sort().reverse(), [reports]);
  const filtered = useMemo(
    () => reports.filter((r) => filterYear === "all" || r.tradingDate.startsWith(filterYear)),
    [reports, filterYear]
  );
  const reportBytes = useMemo(() => reports.reduce((a, r) => a + r.sizeBytes, 0), [reports]);

  const flash = (m: string) => {
    setMessage(m);
    setTimeout(() => setMessage(null), 6000);
  };

  const doExport = async (r: StoredReport) => {
    const blob = new Blob([r.payload], { type: r.format === "csv" ? "text/csv" : "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = r.name;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  const doDelete = async (hashes: string[], what: string) => {
    if (hashes.length === 0) return;
    if (!window.confirm(`Delete ${hashes.length} ${what}? This only removes stored reports — cached analyses are managed separately.`)) return;
    await repository.deleteReports(hashes);
    setSelected(new Set());
    await refresh();
    flash(`Deleted ${hashes.length} report(s).`);
  };

  const wipe = async (fn: () => Promise<unknown>, label: string) => {
    if (!window.confirm(`${label}?`)) return;
    setBusy(true);
    try {
      await fn();
      await refresh();
      flash(`${label.replace("?", "")} — done.`);
    } finally {
      setBusy(false);
    }
  };

  const exportBackup = async () => {
    const blob = await repository.exportBackup();
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `nse-seller-intel-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
    flash("Backup downloaded. Store it somewhere safe — browser data can be cleared.");
  };

  const importBackup = async (file: File) => {
    try {
      const counts = await repository.importBackup(JSON.parse(await file.text()));
      await refresh();
      flash(`Backup imported: ${counts.reports} reports, ${counts.analyses} analyses, ${counts.calendar} calendar years, ${counts.prices} price bars.`);
    } catch (err) {
      flash(`Import failed: ${String((err as Error).message || err)}`);
    }
  };

  const toggle = (hash: string, on: boolean) => {
    setSelected((s) => {
      const next = new Set(s);
      if (on) next.add(hash);
      else next.delete(hash);
      return next;
    });
  };

  return (
    <div className="min-h-dvh bg-background">
      <header className="border-b border-border sticky top-0 z-40 bg-background/95 backdrop-blur">
        <div className="max-w-7xl mx-auto px-4 py-3 flex items-center gap-3">
          <Link to="/" className="flex items-center gap-2 mr-2">
            <span className="w-2 h-2 rounded-full bg-primary" />
            <span className="font-display font-semibold tracking-tight">NSE Seller Intelligence</span>
          </Link>
          <nav className="flex items-center gap-1 text-xs font-mono uppercase tracking-wider">
            <Link to="/app" className="px-2 py-1.5 rounded text-muted-foreground hover:text-foreground transition-colors">Dashboard</Link>
            <span className="px-2 py-1.5 rounded bg-primary/10 text-primary">Storage</span>
            <Link to="/app/backtest" className="px-2 py-1.5 rounded text-muted-foreground hover:text-foreground transition-colors">Backtest</Link>
          </nav>
        </div>
      </header>

      <main className="max-w-7xl mx-auto px-4 py-6 space-y-6">
        <div>
          <h1 className="font-display text-2xl md:text-3xl tracking-tight">Downloaded reports &amp; storage</h1>
          <p className="text-sm text-muted-foreground mt-1 max-w-3xl leading-relaxed">
            Everything lives in your browser's IndexedDB — nothing is retained on the server. Clearing browser data or
            using another browser/device removes local files unless you export a backup. Data marked persistent is
            protected from automatic eviction, but an explicit export is the only real backup.
          </p>
        </div>

        {message && <div className="rounded-md border border-primary/40 bg-primary/10 px-4 py-2.5 text-xs font-mono text-primary">{message}</div>}

        {/* Usage */}
        <div className="grid md:grid-cols-3 gap-4">
          <div className="rounded-lg border border-border bg-card p-5 md:col-span-2">
            <div className="flex justify-between text-xs font-mono mb-2">
              <span className="text-muted-foreground uppercase tracking-wider">Storage used</span>
              <span className="tabular">{formatBytes(usage)}{quota ? ` / ${formatBytes(quota)}` : ""}</span>
            </div>
            <div className="h-2 rounded-full bg-secondary overflow-hidden">
              <div
                className={`h-full rounded-full ${quota && usage / quota > 0.85 ? "bg-down" : quota && usage / quota > 0.6 ? "bg-warn" : "bg-primary"}`}
                style={{ width: `${quota ? Math.min(100, (usage / quota) * 100) : 2}%` }}
              />
            </div>
            {quota && usage / quota > 0.85 && (
              <p className="mt-2 text-xs text-warn font-mono">Approaching the browser storage limit — export a backup and delete old reports.</p>
            )}
            <p className="mt-2 text-[11px] text-muted-foreground font-mono">
              Persistence: {persistent ? "granted — the browser won't auto-evict" : "not granted — the browser may evict under pressure"}
            </p>
          </div>
          <div className="rounded-lg border border-border bg-card p-5">
            <p className="text-[10px] font-mono uppercase tracking-[0.18em] text-muted-foreground mb-2">Backup</p>
            <div className="flex flex-col gap-2">
              <Button variant="outline" onClick={exportBackup} className="font-mono text-xs uppercase tracking-wider min-h-[44px]">Export full backup</Button>
              <Button variant="outline" onClick={() => fileRef.current?.click()} className="font-mono text-xs uppercase tracking-wider min-h-[44px]">Import backup</Button>
              <input ref={fileRef} type="file" accept="application/json" className="hidden" onChange={(e) => e.target.files?.[0] && importBackup(e.target.files[0])} />
            </div>
          </div>
        </div>

        {/* Cache categories — independent deletion controls */}
        <div className="rounded-lg border border-border bg-card p-5">
          <h2 className="font-display text-lg mb-1">Cache categories</h2>
          <p className="text-xs text-muted-foreground mb-4">Each category is deleted independently. Clearing processed cache never deletes original reports.</p>
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" disabled={busy} onClick={() => wipe(repository.clearProcessed, "Clear processed market-data cache (original reports are kept)")} className="font-mono text-xs min-h-[44px] md:min-h-0">Clear processed cache</Button>
            <Button variant="outline" disabled={busy} onClick={() => wipe(repository.clearAnalyses, "Delete all analytical results and prediction history")} className="font-mono text-xs min-h-[44px] md:min-h-0">Clear analyses</Button>
            <Button variant="outline" disabled={busy} onClick={() => wipe(repository.clearCalendar, "Clear calendar cache (a fresh copy will be fetched at next use)")} className="font-mono text-xs min-h-[44px] md:min-h-0">Clear calendar cache</Button>
            <Button variant="outline" disabled={busy} onClick={() => wipe(repository.clearPrices, "Clear stored daily price history used by backtesting")} className="font-mono text-xs min-h-[44px] md:min-h-0">Clear price history</Button>
            <Button variant="outline" disabled={busy} onClick={() => wipe(repository.clearEvents, "Clear the collection & processing log")} className="font-mono text-xs min-h-[44px] md:min-h-0">Clear event log</Button>
          </div>
        </div>

        {/* Reports table */}
        <div className="rounded-lg border border-border bg-card p-5">
          <div className="flex flex-wrap items-center gap-3 mb-4">
            <h2 className="font-display text-lg">Downloaded reports</h2>
            <span className="text-xs font-mono text-muted-foreground">{reports.length} file(s) · {formatBytes(reportBytes)}</span>
            <div className="ml-auto flex flex-wrap items-center gap-2">
              <Select value={filterYear} onValueChange={setFilterYear}>
                <SelectTrigger className="w-[110px] font-mono text-xs min-h-[44px] md:min-h-0"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="all" className="font-mono text-xs">All years</SelectItem>
                  {years.map((y) => <SelectItem key={y} value={y} className="font-mono text-xs">{y}</SelectItem>)}
                </SelectContent>
              </Select>
              <Button variant="outline" disabled={selected.size === 0} onClick={() => doDelete([...selected], "selected report(s)")} className="font-mono text-xs min-h-[44px] md:min-h-0">Delete selected ({selected.size})</Button>
              <Button variant="outline" onClick={() => doDelete(filtered.map((r) => r.hash), `report(s) for ${filterYear === "all" ? "all years" : filterYear}`)} className="font-mono text-xs min-h-[44px] md:min-h-0">
                {filterYear === "all" ? "Delete all" : `Delete year ${filterYear}`}
              </Button>
            </div>
          </div>

          {filtered.length === 0 ? (
            <p className="text-sm text-muted-foreground py-6 text-center">No reports stored yet. Run a collection from the Dashboard.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="text-left text-muted-foreground border-b border-border font-mono uppercase tracking-wider text-[10px]">
                    <th className="py-2 pr-2 w-8"></th>
                    <th className="py-2 pr-3 font-normal">Report</th>
                    <th className="py-2 pr-3 font-normal">Source</th>
                    <th className="py-2 pr-3 font-normal">Trading date</th>
                    <th className="py-2 pr-3 font-normal text-right">Size</th>
                    <th className="py-2 pr-3 font-normal">Downloaded</th>
                    <th className="py-2 pr-3 font-normal">Validation</th>
                    <th className="py-2 pr-3 font-normal">Processed</th>
                    <th className="py-2 font-normal text-right">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {filtered.map((r) => (
                    <tr key={r.hash} className="border-b border-border/40 hover:bg-secondary/40 transition-colors">
                      <td className="py-2 pr-2">
                        <Checkbox checked={selected.has(r.hash)} onCheckedChange={(v) => toggle(r.hash, !!v)} aria-label={`Select ${r.name}`} />
                      </td>
                      <td className="py-2 pr-3 font-mono text-foreground max-w-[240px] truncate" title={`sha256:${r.hash.slice(0, 16)}… — ${r.validationNotes}`}>{r.name}</td>
                      <td className="py-2 pr-3 font-mono text-muted-foreground">{r.source}</td>
                      <td className="py-2 pr-3 font-mono tabular">{r.tradingDate}</td>
                      <td className="py-2 pr-3 font-mono tabular text-right">{formatBytes(r.sizeBytes)}</td>
                      <td className="py-2 pr-3 font-mono text-muted-foreground">{new Date(r.downloadedAt).toLocaleString()}</td>
                      <td className={`py-2 pr-3 font-mono ${r.validationStatus === "valid" ? "text-up" : r.validationStatus === "invalid" ? "text-down" : "text-warn"}`}>{r.validationStatus}</td>
                      <td className="py-2 pr-3 font-mono text-muted-foreground">{r.processingStatus}</td>
                      <td className="py-2 text-right whitespace-nowrap">
                        <button onClick={() => doExport(r)} className="text-primary hover:underline font-mono mr-3 min-h-[44px] md:min-h-0">Export</button>
                        <button onClick={() => doDelete([r.hash], "report")} className="text-down hover:underline font-mono min-h-[44px] md:min-h-0">Delete</button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        <p className="text-[11px] text-muted-foreground font-mono leading-relaxed">
          Note on folder access: saving directly to a folder on your device (File System Access API) is available only
          in Chromium browsers and requires your permission. Where it is unsupported, use Export to save files to your
          normal Downloads folder — the app never claims to write anywhere without permission.
        </p>
      </main>
    </div>
  );
}
