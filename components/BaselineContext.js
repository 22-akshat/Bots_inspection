'use client';
import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { createDefaultBaselinesStore, normalizeBaselinesStore } from '@/lib/baselines';

const BaselineCtx = createContext(null);

export function BaselineProvider({ children }) {
  const [store, setStore] = useState(() => createDefaultBaselinesStore());
  const [selectedId, setSelectedId] = useState('');
  const [loaded, setLoaded] = useState(false);

  const refresh = useCallback(async () => {
    try {
      const r = await fetch('/api/baselines', { cache: 'no-store' });
      if (!r.ok) return;
      const data = await r.json();
      const norm = normalizeBaselinesStore(data);
      setStore(norm);
      setSelectedId((prev) => (prev && norm.items.some((b) => b.id === prev) ? prev : norm.activeId));
      setLoaded(true);
    } catch {
      setLoaded(true);
    }
  }, []);

  useEffect(() => {
    refresh();
  }, [refresh]);

  const selectedBaseline = useMemo(() => {
    const id = selectedId || store.activeId;
    return store.items.find((b) => b.id === id) || store.items[0];
  }, [store, selectedId]);

  const activeBaseline = useMemo(
    () => store.items.find((b) => b.id === store.activeId) || store.items[0],
    [store]
  );

  const value = useMemo(() => ({
    store,
    loaded,
    selectedId: selectedBaseline?.id || store.activeId,
    setSelectedId,
    selectedBaseline,
    activeBaseline,
    refreshBaselines: refresh,
    setBaselinesStoreLocal: (next) => {
      const norm = normalizeBaselinesStore(next);
      setStore(norm);
      setSelectedId((prev) => (prev && norm.items.some((b) => b.id === prev) ? prev : norm.activeId));
    },
  }), [store, loaded, selectedBaseline, activeBaseline, refresh]);

  return <BaselineCtx.Provider value={value}>{children}</BaselineCtx.Provider>;
}

export function useBaselines() {
  const ctx = useContext(BaselineCtx);
  if (!ctx) throw new Error('useBaselines must be used inside BaselineProvider');
  return ctx;
}
