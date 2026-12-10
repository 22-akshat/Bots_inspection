'use client';
import { Suspense } from 'react';
import FleetSnapshotLoader from '@/components/FleetSnapshotLoader';
import DashboardView from '@/components/DashboardView';

export default function BotsPage() {
  return (
    <Suspense fallback={<p className="muted">Loading…</p>}>
      <FleetSnapshotLoader>
        {(props) => <DashboardView {...props} showBackToSummary />}
      </FleetSnapshotLoader>
    </Suspense>
  );
}
