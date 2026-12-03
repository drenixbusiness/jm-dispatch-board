import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Check } from 'lucide-react';
import { can, formatDayUS, formatStamp, BUSINESS_TZ, type SnapshotDay } from '@jm/shared';
import { BoardGrid } from '../components/BoardGrid';
import { TopBar, useAlerts } from '../components/Shell';
import { Empty, ErrorState, Loading } from '../components/States';
import { api } from '../lib/api';
import { useMe } from '../lib/auth';
import { useLive } from '../lib/live';

export function YesterdayPage() {
  const q = useQuery({
    queryKey: ['yesterday'],
    queryFn: () => api<SnapshotDay | null>('GET', '/yesterday'),
  });
  const live = useLive();
  const me = useMe();
  if (q.isLoading) return <Loading />;
  if (q.error) return <ErrorState error={q.error} onRetry={() => void q.refetch()} />;
  const snap = q.data;
  return (
    <>
      <TopBar title="Yesterday">
        {snap && <span className="text-muted">{formatDayUS(snap.day)}</span>}
        {snap?.taken_late && (
          <span className="rounded-full bg-warn-soft px-2 py-0.5 text-[11px] font-medium text-warn">
            Snapshot taken late (SYS-003)
          </span>
        )}
        <span className="rounded-full border border-line px-2 py-0.5 text-[11px] text-muted">
          Read-only
        </span>
      </TopBar>
      {!snap ? (
        <Empty title="No snapshot yet">The first one is taken at 00:00 CT.</Empty>
      ) : (
        <div className="mx-3 mb-3 mt-2 flex min-h-0 flex-1 flex-col sm:mx-6 sm:mb-6">
          <BoardGrid
            rows={snap.trucks}
            groups={snap.groups}
            planReachValue={live.board?.plan_reach ?? 8000}
            canEditRow={() => false}
            allowUpcoming={false}
            hideGross={!can(me.user.role, 'gross.view')}
            testId="yesterday-grid"
          />
        </div>
      )}
    </>
  );
}

export function AlertsPage() {
  const me = useMe();
  const alerts = useAlerts();
  const qc = useQueryClient();
  const admin = can(me.user.role, 'admin.details');
  const ack = useMutation({
    mutationFn: (id: number) => api('POST', `/alerts/${id}/ack`),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['alerts'] }),
  });
  if (alerts.isLoading) return <Loading />;
  if (alerts.error)
    return <ErrorState error={alerts.error} onRetry={() => void alerts.refetch()} />;
  const items = alerts.data?.items ?? [];
  return (
    <>
      <TopBar title="Alerts" />
      {items.length === 0 ? (
        <Empty title="No open alerts">Everything is in sync.</Empty>
      ) : (
        <div className="min-h-0 flex-1 overflow-y-auto px-3 pb-3 pt-2 sm:px-6 sm:pb-6">
          <div className="panel">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Time (CT)</th>
                  <th>Code</th>
                  <th>Message</th>
                  {admin && <th>Detail</th>}
                  {admin && <th />}
                </tr>
              </thead>
              <tbody>
                {items.map((a) => (
                  <tr key={a.id}>
                    <td className="mono whitespace-nowrap">
                      {formatStamp(new Date(a.created_at), BUSINESS_TZ)}
                    </td>
                    <td>
                      <span
                        className={`mono rounded px-1.5 py-0.5 text-[11px] ${a.level === 'critical' ? 'bg-danger text-white' : 'bg-warn-soft text-warn'}`}
                      >
                        {a.code}
                      </span>
                    </td>
                    <td>{a.message}</td>
                    {admin && (
                      <td className="mono max-w-[420px] break-words text-[12px] text-muted">
                        {a.detail}
                      </td>
                    )}
                    {admin && (
                      <td className="text-right">
                        <button
                          className="btn btn-sm"
                          onClick={() => ack.mutate(a.id)}
                          disabled={ack.isPending}
                        >
                          <Check size={13} /> Acknowledge
                        </button>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </>
  );
}
