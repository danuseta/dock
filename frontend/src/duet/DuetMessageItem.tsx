import React from 'react';
import { AlertTriangle, Check, HelpCircle, Reply, ShieldCheck } from 'lucide-react';
import { Button } from '../components/ui';
import { MessageShell, MessageTime } from '../chat/activity/TranscriptParts';
import { agentLook } from '../chat/activity/transcript';
import { Markdown } from '../chat/Markdown';
import { cn } from '../lib/cn';
import { useAgentLooksStore } from '../stores/useAgentLooksStore';
import { claimChip, type ClaimChip } from './pipeline';
import { PILL_CLASS, isStatusColumn, messageAnchor, quoteAuthor, quoteLine, quoteOf, statusPill, type DuetClaim, type DuetMessage, type DuetQuote, type DuetTable, type MessageAction } from './types';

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

const CHIP: Record<ClaimChip, { label: string; className: string; icon: typeof Check }> = {
  verified: { label: 'Verified', className: 'bg-status-merged-bg text-status-merged', icon: ShieldCheck },
  corrected: { label: 'Corrected', className: 'bg-status-warn-bg text-status-warn', icon: AlertTriangle },
  unconfirmed: { label: 'Unconfirmed', className: 'bg-surface-2 text-secondary-foreground', icon: HelpCircle },
};

export const ClaimChipView: React.FC<{ claim: DuetClaim }> = ({ claim }) => {
  const chip = CHIP[claimChip(claim)];
  return <span className={cn('inline-flex items-center gap-1 whitespace-nowrap rounded-xs px-2 py-0.5 text-xs font-semibold', chip.className)} data-chip={claimChip(claim)} title={claim.evidenceRef ?? claim.text}><chip.icon size={12} aria-hidden="true" />{chip.label}</span>;
};

const quoteTime = (at: string) => new Date(at).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });

export const DuetQuoteView: React.FC<{ quote: DuetQuote; onJump?: (id: string) => void; className?: string }> = ({ quote, onJump, className }) => {
  const duetColor = agentLook('duet', useAgentLooksStore((state) => state.looks)).color;
  const own = quote.role === 'user';
  const head = `${quoteAuthor(quote)} · ${quoteTime(quote.at)}`;
  const shell = cn('flex w-full min-w-0 overflow-hidden rounded-sm border border-border bg-surface-1 text-left whitespace-normal', className);
  const body = (
    <>
      <span aria-hidden="true" className={cn('w-[3px] flex-none', own && 'bg-accent')} style={own ? undefined : { background: duetColor }} />
      <span className="block min-w-0 px-2.5 py-1.5">
        <span className={cn('flex items-center gap-1.5 text-xs font-bold', own && 'text-accent')} style={own ? undefined : { color: duetColor }}><Reply size={12} aria-hidden="true" />{head}</span>
        <span className="block truncate text-[0.82rem] font-normal text-secondary-foreground">{quoteLine(quote.text)}</span>
      </span>
    </>
  );
  if (!onJump) return <span className={shell} data-quote={quote.id}>{body}</span>;
  return <button type="button" className={cn(shell, 'cursor-pointer hover:bg-surface-2')} data-quote={quote.id} aria-label={`Go to the quoted message: ${head}`} onClick={() => onJump(quote.id)}>{body}</button>;
};

const ReplyButton: React.FC<{ className: string; onClick: () => void }> = ({ className, onClick }) => (
  <button type="button" className={cn('absolute z-10 inline-flex items-center gap-1.5 rounded-sm border border-border-glow bg-surface-1 px-2 py-0.5 text-xs font-semibold text-secondary-foreground opacity-0 transition-opacity hover:bg-surface-2 hover:text-foreground focus-visible:opacity-100 group-hover:opacity-100 group-focus-within:opacity-100 [@media(hover:none)]:opacity-100', className)} onClick={onClick}>
    <Reply size={13} aria-hidden="true" />Reply
  </button>
);

const FLASH = 'ring-2 ring-accent bg-accent/15';

export const DuetMessageItem: React.FC<{ message: DuetMessage; onAct: (message: DuetMessage, action: MessageAction) => void; claims?: DuetClaim[]; onReply?: (quote: DuetQuote) => void; onJump?: (id: string) => void; flash?: boolean }> = ({ message, onAct, claims = [], onReply, onJump, flash = false }) => {
  if (message.role === 'user') {
    return (
      <li id={messageAnchor(message.id)} className="group relative flex min-w-0 max-w-[80%] flex-col items-end gap-1 self-end">
        {onReply && <ReplyButton className="top-1.5 right-full mr-2" onClick={() => onReply(quoteOf(message))} />}
        <p className={cn('max-w-full whitespace-pre-wrap break-words rounded-[12px] rounded-br-xs border border-accent/30 bg-accent-dim px-3.5 py-2.5 text-[0.95rem] leading-relaxed transition-[box-shadow,background-color] duration-300 [overflow-wrap:anywhere]', flash && FLASH)}>
          {message.replyTo && <DuetQuoteView quote={message.replyTo} onJump={onJump} className="mb-2" />}
          <span className="sr-only">You: </span>{message.text}
        </p>
        <MessageTime at={message.at} />
      </li>
    );
  }
  return (
    <MessageShell name="duet" title="Duet" at={message.at} className="group relative max-w-full">
      {onReply && <ReplyButton className="top-0 right-0" onClick={() => onReply(quoteOf(message))} />}
      <div id={messageAnchor(message.id)} className={cn('min-w-0 rounded-sm transition-[box-shadow,background-color] duration-300', flash && FLASH)}>
        {message.replyTo && <DuetQuoteView quote={message.replyTo} onJump={onJump} className="mb-2" />}
        <div className="min-w-0 break-words text-[0.95rem] leading-relaxed text-foreground [overflow-wrap:anywhere]"><Markdown text={keepLineBreaks(message.text)} /></div>
      </div>
      {claims.length > 0 && <div className="mt-2 flex flex-wrap gap-1.5" aria-label="Evidence">{claims.map((claim) => <ClaimChipView key={claim.id} claim={claim} />)}</div>}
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
