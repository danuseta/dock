import React, { useState } from 'react';
import { useQuery } from '@apollo/client';
import { ScrollText } from 'lucide-react';
import { GET_LOG_TICKETS, GET_TICKET_LOG } from '../graphql/queries';
import { LoadingSkeleton } from '../components/LoadingSkeleton';
import { Badge, Card, Page, PageHeader, Select } from '../components/ui';
import { CopyButton } from '../chat/CopyButton';
import { cn } from '../lib/cn';
import { isInitialQueryLoading } from '../lib/queryPolicy';
import { LOG_FILTERS, clockOf, dayOf, entriesOn, formatClock, formatTotal, logDays, logText, stageLabel, stageTimes, type TicketLog } from '../lib/ticketLog';

interface LogTicket { key: string; title: string; stage: string; updatedAt: string }

const ALL = 'all';

const LogsPage: React.FC = () => {
  const { data: ticketData, loading: ticketsLoading } = useQuery<{ orchestrations: LogTicket[] }>(GET_LOG_TICKETS, { fetchPolicy: 'cache-and-network' });
  const tickets = [...(ticketData?.orchestrations ?? [])].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  const [picked, setPicked] = useState<string | null>(null);
  const key = picked ?? tickets[0]?.key ?? null;
  const { data, loading, error } = useQuery<{ ticketLog: TicketLog | null }>(GET_TICKET_LOG, { variables: { key }, skip: !key, fetchPolicy: 'cache-and-network' });
  const [pickedDay, setPickedDay] = useState<string | null>(null);
  const [filter, setFilter] = useState<string>(ALL);

  if (isInitialQueryLoading(ticketsLoading, ticketData)) return <Page width="full"><LoadingSkeleton /></Page>;

  const log = data?.ticketLog ?? null;
  const entries = log?.entries ?? [];
  const days = logDays(entries);
  const today = dayOf(new Date().toISOString());
  const day = pickedDay && days.includes(pickedDay) ? pickedDay : days[0] ?? today;
  const dayEntries = entriesOn(entries, day);
  const shown = filter === ALL ? dayEntries : dayEntries.filter((entry) => entry.stage === filter);
  const times = stageTimes(dayEntries);

  return (
    <Page width="full">
      <PageHeader>
        <div>
          <p className="mb-1 text-xs font-semibold text-muted-foreground">SYSTEM</p>
          <h1 className="flex items-center gap-2 text-balance font-display text-3xl font-bold"><ScrollText size={24} aria-hidden="true" />Logs</h1>
          <p className="mt-1 text-pretty text-sm text-secondary-foreground">From the ledger and the DOCK stream. Nothing new is recorded.</p>
        </div>
      </PageHeader>
      {!tickets.length ? <Card className="text-sm text-muted-foreground">No ticket run yet. A ticket shows here once its ledger reaches DOCK.</Card> : (
        <div className="grid grid-cols-[minmax(0,1fr)_260px] items-start gap-5 max-[1000px]:grid-cols-1">
          <Card className="min-w-0 p-4">
            <div className="mb-3 flex flex-wrap items-center gap-2">
              <div className="w-56"><Select aria-label="Ticket" value={key ?? ''} onValueChange={(value) => { setPicked(value); setPickedDay(null); setFilter(ALL); }} options={tickets.map((ticket) => ({ value: ticket.key, label: ticket.title ? `${ticket.key} · ${ticket.title}` : ticket.key }))} /></div>
              <div className="w-40"><Select aria-label="Day" value={day} onValueChange={setPickedDay} options={(days.length ? days : [today]).map((item) => ({ value: item, label: item === today ? 'Today' : item }))} /></div>
            </div>
            <div className="mb-3 flex flex-wrap gap-1.5" role="radiogroup" aria-label="Stage">
              {[ALL, ...LOG_FILTERS].map((stage) => (
                <button key={stage} type="button" role="radio" aria-checked={filter === stage} onClick={() => setFilter(stage)} className={cn('inline-flex items-center rounded-xs border px-2.5 py-1 text-[0.78rem] max-[900px]:min-h-11', filter === stage ? 'border-accent bg-accent-dim text-foreground' : 'border-border bg-surface-1 text-secondary-foreground hover:border-border-glow')}>{stage === ALL ? 'All' : stageLabel(stage)}</button>
              ))}
            </div>
            {error && <p className="text-sm text-status-conflict" role="alert">{error.message}</p>}
            {loading && !data ? <LoadingSkeleton /> : !shown.length ? <p className="text-sm text-muted-foreground" role="status">Nothing recorded for this day{filter === ALL ? '' : ` in ${stageLabel(filter)}`}.</p> : (
              <table className="w-full table-fixed border-collapse text-sm">
                <thead>
                  <tr className="text-left text-[0.6875rem] font-semibold text-muted-foreground">
                    <th className="w-16 py-1.5 font-semibold">TIME</th>
                    <th className="w-20 py-1.5 font-semibold">STAGE</th>
                    <th className="py-1.5 font-semibold">WHAT HAPPENED</th>
                    <th className="w-20 py-1.5 font-semibold">SOURCE</th>
                  </tr>
                </thead>
                <tbody>
                  {shown.map((entry, index) => (
                    <tr key={`${entry.at}-${index}`} className="border-t border-border align-top">
                      <td className="py-2 font-mono text-xs text-muted-foreground">{clockOf(entry.at)}</td>
                      <td className="py-2"><Badge className="font-mono text-[0.68rem]">{stageLabel(entry.stage)}</Badge></td>
                      <td className="break-words py-2 text-pretty text-foreground">{entry.text}</td>
                      <td className="py-2 font-mono text-xs text-muted-foreground">{entry.source}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </Card>
          <Card className="flex flex-col gap-3 p-4" aria-label="Ticket summary">
            <dl className="m-0 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1.5 text-sm">
              <dt className="text-muted-foreground">Ticket</dt><dd className="m-0 font-mono">{key}</dd>
              <dt className="text-muted-foreground">Stage</dt><dd className="m-0 font-mono">{log ? stageLabel(log.stage) : '-'}</dd>
              <dt className="text-muted-foreground">Total</dt><dd className="m-0 font-mono">{formatTotal(times.total)}</dd>
            </dl>
            <div>
              <p className="mb-1.5 text-[0.6875rem] font-semibold text-muted-foreground">TIME PER STAGE</p>
              {times.stages.length ? (
                <ul className="m-0 flex list-none flex-col gap-1 p-0 text-sm">
                  {times.stages.map((item) => <li key={item.stage} className="flex justify-between"><span>{stageLabel(item.stage)}</span><span className="font-mono">{formatClock(item.ms)}</span></li>)}
                </ul>
              ) : <p className="m-0 text-xs text-muted-foreground">Not enough lines this day.</p>}
            </div>
            <div>
              <p className="mb-1 text-[0.6875rem] font-semibold text-muted-foreground">EXPORT</p>
              <CopyButton text={log ? logText(log, day, dayEntries) : ''} label="Copy as text" className="text-xs" />
            </div>
            <p className="m-0 text-pretty text-xs text-muted-foreground">Taken from the stage ledger and the DOCK stream, not a third recorder.</p>
          </Card>
        </div>
      )}
    </Page>
  );
};

export default LogsPage;
