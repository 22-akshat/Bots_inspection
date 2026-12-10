'use client';
import FleetSnapshotLoader from '@/components/FleetSnapshotLoader';
import FleetSummaryView from '@/components/FleetSummaryView';

export default function DashboardSummaryPage() {
  return (
    <FleetSnapshotLoader>
      {(props) => <FleetSummaryView {...props} />}
    </FleetSnapshotLoader>
  );
}
