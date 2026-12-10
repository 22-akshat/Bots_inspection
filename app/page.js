'use client';
import FleetSnapshotLoader from '@/components/FleetSnapshotLoader';
import DashboardView from '@/components/DashboardView';

export default function DashboardPage() {
  return (
    <FleetSnapshotLoader>
      {(props) => <DashboardView {...props} />}
    </FleetSnapshotLoader>
  );
}
