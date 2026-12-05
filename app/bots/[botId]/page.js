'use client';
import { useMemo } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { Msg, EmptyState } from '@/components/ui';
import { diffBot } from '@/lib/diff';
import { typeOf } from '@/lib/analysis';
import { appCol } from '@/lib/constants';
import { useApi, fmtDate } from '@/lib/useApi';

export default function BotPage() {
  const params = useParams();
  const botId = decodeURIComponent(String(params.botId || ''));
  const hist = useApi('/api/bots/' + encodeURIComponent(botId));
  const settings = useApi('/api/settings');

  const items = useMemo(() => {
    if (!hist.data || !settings.data) return [];
    const { baselines, extraColumns } = settings.data;
    return hist.data.map((h, i) => ({
      ...h,
      changes: i === 0 ? [] : diffBot(hist.data[i - 1].record, h.record, baselines, extraColumns),
    })).reverse();
  }, [hist.data, settings.data]);

  const error = hist.error || settings.error;
  if (error) return <Msg kind="err">{error}</Msg>;
  if (hist.loading || settings.loading) return <p className="muted">Loading…</p>;
  if (!items.length) return <EmptyState title={'Bot ' + botId + ' not found'}>It is not in any saved import. <Link href="/">Back to dashboard</Link></EmptyState>;

  const latest = items[0].record;
  const type = typeOf(latest);
  const bl = (settings.data.baselines[type.toLowerCase()]) || {};
  const dead = latest.bot_status === 'dead_bot';
  const apps = Object.keys(bl);

  return (
    <>
      <header>
        <h1>Bot {botId}</h1>
        <p className="muted">{type} · {latest.ip || 'no ip'} · {latest.bot_status || 'no status'} · {dead ? 'no data in the latest import' : 'VDA ' + (latest.vda_version || '—')} · in {items.length} import(s)</p>
      </header>

      <section className="sec">
        <h2>Timeline</h2>
        <div className="tl">
          {items.map((it, idx) => (
            <div key={it.import.id} className={'item' + (it.changes.length ? ' chg' : '')}>
              <b>#{it.import.id}</b> <span className="muted">{it.import.fileName} · {fmtDate(it.import.createdAt)}</span>
              <div className="chips" style={{ marginTop: 6 }}>
                <span className="chip">{it.record.bot_status || 'no status'}</span>
                {idx === items.length - 1 ? <span className="chip">first seen</span> : null}
                {it.changes.length === 0 && idx !== items.length - 1 ? <span className="chip good">no change</span> : null}
              </div>
              {it.changes.length ? (
                <div className="tablewrap" style={{ marginTop: 8 }}>
                  <table>
                    <thead><tr>{['Field', 'Before', 'Now'].map((l) => <th key={l}>{l}</th>)}</tr></thead>
                    <tbody>{it.changes.map((c) => <tr key={c.key}><td className="bold">{c.label}</td><td className="mono">{c.from}</td><td className="warn mono">{c.to}</td></tr>)}</tbody>
                  </table>
                </div>
              ) : null}
            </div>
          ))}
        </div>
      </section>

      {!dead ? (
        <section className="sec">
          <h2>Latest app versions</h2>
          <div className="tablewrap">
            <table>
              <thead><tr>{['App', 'Running', 'Baseline', ''].map((l) => <th key={l}>{l}</th>)}</tr></thead>
              <tbody>
                {apps.map((a) => {
                  const v = latest[appCol(a)] || '(not installed)';
                  const ok = v === bl[a].v;
                  return <tr key={a}><td className="bold">{a}</td><td className={'mono ' + (ok ? '' : 'bad')}>{v}</td><td className="mono">{bl[a].v}</td><td className={ok ? 'ok' : 'bad'}>{ok ? 'match' : 'differs'}</td></tr>;
                })}
              </tbody>
            </table>
          </div>
        </section>
      ) : null}
    </>
  );
}
