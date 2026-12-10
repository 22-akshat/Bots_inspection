'use client';
import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { EmptyState, Msg } from '@/components/ui';
import { analyze } from '@/lib/analysis';
import { downloadBlob } from '@/lib/download';
import { useApi } from '@/lib/useApi';
import { buildTypedXlsx, buildXlsx } from '@/lib/xlsx-export';

/**
 * Shared snapshot loader for Page 1 (Summary) and Page 2 (/bots Table).
 * Fetches saved imports, settings, selected snapshot, and provides Excel export.
 */
export default function FleetSnapshotLoader({ children }) {
  const imports = useApi('/api/imports');
  const settings = useApi('/api/settings');
  const [sel, setSel] = useState('');
  const [err, setErr] = useState('');
  const list = imports.data || [];

  useEffect(() => {
    const id = new URLSearchParams(window.location.search).get('import');
    if (id) setSel(id);
  }, []);

  const cur = sel || (list[0] ? String(list[0].id) : null);
  const snap = useApi(cur ? '/api/imports/' + cur : null);
  const model = useMemo(
    () => (snap.data && settings.data ? analyze(snap.data.records, settings.data.baselines, settings.data.extraColumns) : null),
    [snap.data, settings.data]
  );
  const idx = list.findIndex((i) => String(i.id) === cur);
  const previous = idx >= 0 ? list[idx + 1] : null;
  const isLatestSelected = Boolean(list[0] && cur === String(list[0].id));

  async function onExport(exportCtx = null) {
    setErr('');
    try {
      let diff = null;
      if (previous) {
        const r = await fetch('/api/diff?from=' + previous.id + '&to=' + cur);
        const j = await r.json();
        if (r.ok) diff = j.diff;
      }
      const dateStr = new Date().toISOString().slice(0, 10);
      if (exportCtx && exportCtx.activeType) {
        const blob = buildTypedXlsx({
          activeType: exportCtx.activeType,
          visibleCols: exportCtx.visibleCols,
          colLabels: exportCtx.colLabels,
          bots: exportCtx.bots,
          baselines: settings.data.baselines,
          selectedBaseline: exportCtx.selectedBaseline || null,
          diff,
          getCellText: exportCtx.getCellText,
        });
        downloadBlob(blob, `${exportCtx.activeType}_Bot_Fleet_Check_${dateStr}.xlsx`);
      } else {
        const blob = buildXlsx(model, settings.data.baselines, settings.data.extraColumns, diff);
        downloadBlob(blob, `Bot_Fleet_Check_${dateStr}.xlsx`);
      }
    } catch (e) {
      setErr(e.message);
    }
  }

  const error = imports.error || settings.error || snap.error;
  if (error) return <Msg kind="err">{error} (Is DATABASE_URL set and the schema pushed? See README.)</Msg>;
  if (imports.loading || settings.loading) return <p className="muted">Loading…</p>;
  if (!list.length) {
    return (
      <EmptyState title="No data yet">
        Import your first bot_details file to see the dashboard. <Link href="/import">Go to Import</Link>
      </EmptyState>
    );
  }

  return (
    <>
      <Msg kind="err">{err}</Msg>
      {snap.loading || !snap.data ? <p className="muted">Loading…</p> : children({
        records: snap.data.records,
        importInfo: snap.data.import,
        imports: list,
        selectedImportId: cur,
        isLatestSelected,
        onSelectImport: setSel,
        previousId: previous ? previous.id : null,
        model,
        baselines: settings.data?.baselines,
        extraColumns: settings.data?.extraColumns || [],
        onExport: model ? onExport : null,
      })}
    </>
  );
}
