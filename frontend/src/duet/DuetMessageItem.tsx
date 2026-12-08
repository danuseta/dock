import React from 'react';
import { AlertTriangle, Check } from 'lucide-react';
import { Button } from '../components/ui';
import { MessageShell, MessageTime } from '../chat/activity/TranscriptParts';
import { Markdown } from '../chat/Markdown';
import { cn } from '../lib/cn';
import { PILL_CLASS, isStatusColumn, statusPill, type DuetMessage, type DuetTable, type MessageAction } from './types';

const cellClass = 'border-b border-border px-2.5 py-1.5 text-left align-top';

const LIST_LINE = /^\s*(?:[-*]|\d+\.)\s/;

const keepLineBreaks = (text: string) => text.split('\n').reduce((out, line, index, lines) => {
  if (index === 0) return line;
  const previous = lines[index - 1];
  if (!line.trim() || !previous.trim() || LIST_LINE.test(line)) return `${out}\n${line}`;
  if (LIST_LINE.test(previous)) return `${out}\n\n${line}`;
  return `${out}  \n${line}`;
}, '');

export const DuetTableView: React.FC<{ table: DuetTable }> = ({ table }) => (
  <div className="mt-3 max-w-full overflow-x-auto rounded-sm border border-border">
    <table className="w-full border-collapse text-sm">
      <thead className="bg-surface-1"><tr>{table.columns.map((column, index) => <th key={index} scope="col" className={cn(cellClass, 'whitespace-nowrap font-semibold text-secondary-foreground')}>{column}</th>)}</tr></thead>
      <tbody>
        {table.rows.map((row, rowIndex) => (
          <tr key={rowIndex} className="last:[&>td]:border-b-0">
            {table.columns.map((column, index) => {
              const value = row[index] ?? '';
              const pill = isStatusColumn(column) ? statusPill(value) : null;
              return <td key={index} className={cn(cellClass, 'break-words [overflow-wrap:anywhere]')}>{pill ? <span className={cn('inline-flex items-center whitespace-nowrap rounded-xs px-2 py-0.5 text-xs font-semibold', PILL_CLASS[pill])}>{value}</span> : value}</td>;
            })}
          </tr>
        ))}
      </tbody>
    </table>
  </div>
);

export const DuetMessageItem: React.FC<{ message: DuetMessage; onAct: (message: DuetMessage, action: MessageAction) => void }> = ({ message, onAct }) => {
  if (message.role === 'user') {
    return (
      <li className="flex min-w-0 max-w-[80%] flex-col items-end gap-1 self-end">
        <p className="max-w-full whitespace-pre-wrap break-words rounded-[12px] rounded-br-xs border border-accent/30 bg-accent-dim px-3.5 py-2.5 text-[0.95rem] leading-relaxed [overflow-wrap:anywhere]"><span className="sr-only">You: </span>{message.text}</p>
        <MessageTime at={message.at} />
      </li>
    );
  }
  return (
    <MessageShell name="duet" title="Duet" at={message.at} className="max-w-full">
      <div className="min-w-0 break-words text-[0.95rem] leading-relaxed text-foreground [overflow-wrap:anywhere]"><Markdown text={keepLineBreaks(message.text)} /></div>
      {message.table && message.table.columns.length > 0 && <DuetTableView table={message.table} />}
      {message.actions.length > 0 && !message.resolved && (
        <div className="mt-3 flex flex-wrap gap-2">
          {message.actions.map((action) => action.done ? <span key={action.id} className="inline-flex h-9 items-center gap-1.5 text-sm text-status-merged"><Check size={14} aria-hidden="true" />{action.done}</span> : <Button key={action.id} size="sm" variant={action.id === 'merge-anyway' ? 'danger' : action.primary ? 'primary' : 'default'} className="h-9 px-4 text-sm" onClick={() => onAct(message, action)}>{action.id === 'merge-anyway' && <AlertTriangle size={14} aria-hidden="true" />}{action.label}</Button>)}
        </div>
      )}
      {message.resolved && <p className="mt-2 inline-flex items-center gap-1.5 text-sm text-status-merged"><Check size={14} aria-hidden="true" />{message.resolved}</p>}
    </MessageShell>
  );
};
