'use client';
import { useEffect, useMemo, useState } from 'react';
import {
  buildFwFromSnapshot,
  cloneTypeBaseline,
  parsePasteFwList,
} from '@/lib/baselines';
import { FW_VERSIONS_PREFIX } from '@/lib/constants';
import { fmtDate, useApi } from '@/lib/useApi';

function TypeFwPreview({
  typ,
  fwMap,
  supportMap = null,
  excludedList = [],
  reachCount = null,
  isSnapshot = false,
  onChangeVersion,
  onRemoveComp,
  onAddComp,
}) {
  const [adding, setAdding] = useState(false);
  const [newComp, setNewComp] = useState('');
  const [newVer, setNewVer] = useState('');

  const entries = useMemo(
    () => Object.entries(fwMap || {}).sort((a, b) => a[0].localeCompare(b[0])),
    [fwMap]
  );

  return (
    <div className="nb-type-box">
      <div className="nb-type-head">
        <div className="nb-type-title">
          <strong>{typ}</strong>
          <span className="v2-badge b-neu bs-tabnums">{entries.length} component{entries.length === 1 ? '' : 's'}</span>
          {isSnapshot && reachCount !== null ? (
            <span className="muted" style={{ fontSize: 11.5 }}>{reachCount} reachable</span>
          ) : null}
        </div>
        {!adding ? (
          <button type="button" className="small" onClick={() => setAdding(true)}>
            + Add
          </button>
        ) : null}
      </div>

      {adding ? (
        <div className="nb-add-row">
          <input
            type="text"
            className="mono"
            placeholder="component"
            value={newComp}
            onChange={(e) => setNewComp(e.target.value)}
            aria-label={`New ${typ} component name`}
          />
          <input
            type="text"
            className="mono"
            placeholder="version"
            value={newVer}
            onChange={(e) => setNewVer(e.target.value)}
            aria-label={`New ${typ} component version`}
          />
          <button
            type="button"
            className="small primary"
            disabled={!newComp.trim() || !newVer.trim()}
            onClick={() => {
              let comp = newComp.trim();
              if (comp.startsWith(FW_VERSIONS_PREFIX)) comp = comp.slice(FW_VERSIONS_PREFIX.length).trim();
              const ver = newVer.trim();
              if (!comp || !ver) return;
              onAddComp(comp, ver);
              setNewComp('');
              setNewVer('');
              setAdding(false);
            }}
          >
            Add
          </button>
          <button
            type="button"
            className="small"
            onClick={() => {
              setAdding(false);
              setNewComp('');
              setNewVer('');
            }}
          >
            Cancel
          </button>
        </div>
      ) : null}

      {entries.length === 0 ? (
        <div className="bs-empty-box" style={{ padding: '12px 10px', fontSize: 12 }}>
          No {typ} FW components in preview.
        </div>
      ) : (
        <div className="nb-table-wrap">
          <table className="bs-fw-table nb-table">
            <thead>
              <tr>
                <th>Component</th>
                <th>Expected version</th>
                {isSnapshot ? <th>Bots</th> : null}
                <th style={{ width: 34 }} aria-label="Remove" />
              </tr>
            </thead>
            <tbody>
              {entries.map(([comp, ver]) => {
                const sup = supportMap?.[comp];
                const isEmpty = !String(ver ?? '').trim();
                return (
                  <tr key={comp}>
                    <td className="mono bold bs-wrap-any" style={{ fontSize: 12 }}>{comp}</td>
                    <td>
                      <input
                        type="text"
                        className={`mono bs-fw-ver-input${isEmpty ? ' is-invalid' : ''}`}
                        value={ver}
                        onChange={(e) => onChangeVersion(comp, e.target.value)}
                        aria-label={`${typ} ${comp} expected version`}
                      />
                    </td>
                    {isSnapshot ? (
                      <td className="muted bs-tabnums" style={{ fontSize: 11.5, whiteSpace: 'nowrap' }}>
                        {sup ? `${sup.count}/${sup.total}` : '—'}
                      </td>
                    ) : null}
                    <td>
                      <button
                        type="button"
                        className="nb-rm-btn"
                        title={`Remove ${comp}`}
                        aria-label={`Remove ${comp} from ${typ}`}
                        onClick={() => onRemoveComp(comp)}
                      >
                        &times;
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {isSnapshot && excludedList.length > 0 ? (
        <div className="muted" style={{ fontSize: 11.5 }}>
          Excluded (&lt;50% bots):{' '}
          <span className="mono">
            {excludedList.map((x) => `${x.comp} (${x.present}/${x.total})`).join(', ')}
          </span>
        </div>
      ) : null}
    </div>
  );
}

/**
 * Form + editable preview card for creating a new baseline from a snapshot or pasted lists.
 */
export default function NewBaselineCard({
  store,
  activeBaseline,
  latestImportData,
  latestLoading,
  importsList,
  savingBase,
  onCreateBaseline,
  onClose,
}) {
  const [name, setName] = useState('');
  const [source, setSource] = useState('latest');
  const [htmPaste, setHtmPaste] = useState('');
  const [vtmPaste, setVtmPaste] = useState('');
  const [draftFw, setDraftFw] = useState({ HTM: {}, VTM: {} });
  const [submitAttempted, setSubmitAttempted] = useState(false);
  const [formError, setFormError] = useState('');

  const selectedImportId = source.startsWith('import:') ? source.slice(7) : '';
  const selectedImport = useApi(selectedImportId ? `/api/imports/${selectedImportId}` : null);

  const isPaste = source === 'paste';
  const activeRecords = source === 'latest'
    ? (latestImportData?.records || [])
    : (selectedImportId ? (selectedImport.data?.records || []) : []);
  const snapshotLoading = !isPaste && (source === 'latest' ? latestLoading && !latestImportData : selectedImport.loading);
  const snapshotError = !isPaste && selectedImportId ? selectedImport.error : '';

  const snapshotResult = useMemo(() => {
    if (isPaste || !activeRecords.length) {
      return { fwVersions: { HTM: {}, VTM: {} }, support: { HTM: {}, VTM: {} }, excluded: { HTM: [], VTM: [] }, reachCounts: { HTM: 0, VTM: 0 } };
    }
    return buildFwFromSnapshot(activeRecords, 0.5);
  }, [isPaste, activeRecords]);

  const pasteResult = useMemo(() => {
    if (!isPaste) return { HTM: { fwVersions: {}, errors: [] }, VTM: { fwVersions: {}, errors: [] } };
    return {
      HTM: parsePasteFwList(htmPaste),
      VTM: parsePasteFwList(vtmPaste),
    };
  }, [isPaste, htmPaste, vtmPaste]);

  useEffect(() => {
    if (isPaste) {
      setDraftFw({
        HTM: { ...pasteResult.HTM.fwVersions },
        VTM: { ...pasteResult.VTM.fwVersions },
      });
    } else {
      setDraftFw({
        HTM: { ...snapshotResult.fwVersions.HTM },
        VTM: { ...snapshotResult.fwVersions.VTM },
      });
    }
  }, [isPaste, source, snapshotResult, pasteResult]);

  const trimmedName = name.trim();
  const isDuplicateName = Boolean(
    trimmedName && store.items.some((b) => b.name.trim().toLowerCase() === trimmedName.toLowerCase())
  );
  const nameErr = isDuplicateName
    ? `A baseline named "${trimmedName}" already exists.`
    : (submitAttempted && !trimmedName ? 'Baseline name is required.' : '');

  const pasteErrors = useMemo(() => {
    if (!isPaste) return [];
    return [
      ...pasteResult.HTM.errors.map((e) => ({ typ: 'HTM', ...e })),
      ...pasteResult.VTM.errors.map((e) => ({ typ: 'VTM', ...e })),
    ];
  }, [isPaste, pasteResult]);

  const hasEmptyPreviewVersion = useMemo(
    () =>
      Object.values(draftFw.HTM).some((v) => !String(v ?? '').trim()) ||
      Object.values(draftFw.VTM).some((v) => !String(v ?? '').trim()),
    [draftFw]
  );

  const olderImports = useMemo(() => {
    const list = Array.isArray(importsList) ? importsList : [];
    const latestId = latestImportData?.import?.id ?? list[0]?.id;
    return list.filter((imp) => imp.id !== latestId);
  }, [importsList, latestImportData]);

  const latestMeta = latestImportData?.import || (Array.isArray(importsList) ? importsList[0] : null);

  async function handleSave(e) {
    e.preventDefault();
    setSubmitAttempted(true);
    setFormError('');

    if (!trimmedName || isDuplicateName) return;
    if (pasteErrors.length > 0) {
      setFormError('Fix invalid lines in pasted lists before saving.');
      return;
    }
    if (hasEmptyPreviewVersion) {
      setFormError('Expected version cannot be empty for any listed component.');
      return;
    }

    const cleanFw = (obj) => {
      const out = {};
      for (const [k, v] of Object.entries(obj || {})) {
        const comp = String(k).trim();
        const ver = String(v ?? '').trim();
        if (comp && ver) out[comp] = ver;
      }
      return out;
    };

    const htm = cloneTypeBaseline(activeBaseline?.htm, 'HTM');
    htm.fwVersions = cleanFw(draftFw.HTM);

    const vtm = cloneTypeBaseline(activeBaseline?.vtm, 'VTM');
    vtm.fwVersions = cleanFw(draftFw.VTM);

    const sourceNote = isPaste
      ? 'Created from pasted list'
      : (source === 'latest'
        ? `Created from snapshot #${latestMeta?.id || 'latest'}`
        : `Created from snapshot #${selectedImportId}`);

    await onCreateBaseline({
      action: 'create',
      name: trimmedName,
      htm,
      vtm,
      note: sourceNote,
    }, trimmedName);
  }

  const updateTypeComp = (typ, comp, val) => {
    setDraftFw((prev) => ({
      ...prev,
      [typ]: { ...prev[typ], [comp]: val },
    }));
  };

  const removeTypeComp = (typ, comp) => {
    setDraftFw((prev) => {
      const next = { ...prev[typ] };
      delete next[comp];
      return { ...prev, [typ]: next };
    });
  };

  const canSave = Boolean(
    trimmedName &&
    !isDuplicateName &&
    !snapshotLoading &&
    !snapshotError &&
    pasteErrors.length === 0 &&
    !hasEmptyPreviewVersion &&
    !savingBase
  );

  return (
    <section className="v2-card bs-card nb-card" aria-labelledby="nb-card-title">
      <div className="bs-card-head nb-head">
        <div>
          <h2 id="nb-card-title" className="bs-card-title">New baseline</h2>
          <p className="bs-card-desc">
            Create a new baseline without changing the active baseline ({activeBaseline?.name || 'Baseline 1.0'}). Non-FW rules (VDA, speed, time, PLC, map, camera recheck) are copied from it.
          </p>
        </div>
        <button type="button" className="small" onClick={onClose} disabled={savingBase}>
          Cancel
        </button>
      </div>

      <form className="bs-card-body" onSubmit={handleSave}>
        <div className="bs-field-grid">
          <div className="bs-field">
            <label htmlFor="nb-name" className="bs-field-label">Baseline name</label>
            <div className="bs-input-row">
              <input
                id="nb-name"
                type="text"
                className={nameErr ? 'is-invalid' : undefined}
                value={name}
                onChange={(e) => { setName(e.target.value); setFormError(''); }}
                placeholder="e.g. Baseline 2.0"
                autoFocus
              />
            </div>
            {nameErr ? <div className="bs-err-msg">{nameErr}</div> : null}
          </div>

          <div className="bs-field">
            <label htmlFor="nb-source" className="bs-field-label">Source</label>
            <div className="bs-input-row">
              <select
                id="nb-source"
                value={source}
                onChange={(e) => { setSource(e.target.value); setFormError(''); }}
                style={{ width: '100%' }}
              >
                <option value="latest">
                  Latest snapshot{latestMeta ? ` (#${latestMeta.id} · ${latestMeta.fileName})` : ''}
                </option>
                {olderImports.map((imp) => (
                  <option key={imp.id} value={`import:${imp.id}`}>
                    #{imp.id} · {imp.fileName} · {fmtDate(imp.createdAt)}
                  </option>
                ))}
                <option value="paste">Paste list</option>
              </select>
            </div>
          </div>
        </div>

        {isPaste ? (
          <div className="bs-field-grid">
            <div className="bs-field">
              <label htmlFor="nb-paste-htm" className="bs-field-label">HTM versions</label>
              <textarea
                id="nb-paste-htm"
                className="mono nb-textarea"
                value={htmPaste}
                onChange={(e) => setHtmPaste(e.target.value)}
                placeholder={'agent_assistant=1.4.1.2026120702\nnav_process=356_00_201_01.2606010919'}
                spellCheck={false}
              />
            </div>
            <div className="bs-field">
              <label htmlFor="nb-paste-vtm" className="bs-field-label">VTM versions</label>
              <textarea
                id="nb-paste-vtm"
                className="mono nb-textarea"
                value={vtmPaste}
                onChange={(e) => setVtmPaste(e.target.value)}
                placeholder={'agent_assistant=1.4.1.2026120702\nnav_process=356_00_201_01.2606010919'}
                spellCheck={false}
              />
            </div>
          </div>
        ) : null}

        <div className="nb-preview-sec">
          <div className="nb-preview-head">
            <strong>Preview (editable before saving)</strong>
            <span className="muted" style={{ fontSize: 12 }}>
              {isPaste
                ? 'One component=version per line; blank lines & extra spaces ignored.'
                : 'Most common FW version per reachable bot; components in <50% of bots excluded.'}
            </span>
          </div>

          {snapshotLoading ? (
            <div className="muted" style={{ fontSize: 12.5 }}>Loading snapshot records…</div>
          ) : null}
          {snapshotError ? (
            <div className="bs-err-msg">Could not load snapshot: {snapshotError}</div>
          ) : null}

          {pasteErrors.length > 0 ? (
            <div className="nb-error-box" role="alert">
              <strong>Invalid lines found:</strong>
              <ul>
                {pasteErrors.map((err, i) => (
                  <li key={`${err.typ}-${err.line}-${i}`}>
                    <strong>{err.typ}</strong> {err.message}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}

          {!snapshotLoading && !snapshotError ? (
            <div className="nb-preview-grid">
              <TypeFwPreview
                typ="HTM"
                fwMap={draftFw.HTM}
                supportMap={isPaste ? null : snapshotResult.support.HTM}
                excludedList={isPaste ? [] : snapshotResult.excluded.HTM}
                reachCount={isPaste ? null : snapshotResult.reachCounts.HTM}
                isSnapshot={!isPaste}
                onChangeVersion={(comp, val) => updateTypeComp('HTM', comp, val)}
                onRemoveComp={(comp) => removeTypeComp('HTM', comp)}
                onAddComp={(comp, ver) => updateTypeComp('HTM', comp, ver)}
              />
              <TypeFwPreview
                typ="VTM"
                fwMap={draftFw.VTM}
                supportMap={isPaste ? null : snapshotResult.support.VTM}
                excludedList={isPaste ? [] : snapshotResult.excluded.VTM}
                reachCount={isPaste ? null : snapshotResult.reachCounts.VTM}
                isSnapshot={!isPaste}
                onChangeVersion={(comp, val) => updateTypeComp('VTM', comp, val)}
                onRemoveComp={(comp) => removeTypeComp('VTM', comp)}
                onAddComp={(comp, ver) => updateTypeComp('VTM', comp, ver)}
              />
            </div>
          ) : null}
        </div>

        {formError ? <div className="bs-err-msg">{formError}</div> : null}
        {hasEmptyPreviewVersion ? (
          <div className="bs-err-msg">Fill in or remove any component with an empty version.</div>
        ) : null}

        <div className="nb-actions">
          <button type="button" onClick={onClose} disabled={savingBase}>
            Cancel
          </button>
          <button type="submit" className="primary" disabled={!canSave}>
            {savingBase ? 'Saving…' : 'Save baseline'}
          </button>
        </div>
      </form>
    </section>
  );
}
