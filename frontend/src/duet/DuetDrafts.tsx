import React, { useState } from 'react';
import { MessagesSquare, Send, X } from 'lucide-react';
import { Button, Input } from '../components/ui';
import type { DuetDraft } from './types';

const KIND: Record<string, string> = { blocker: 'Blocker nudge', 'uat-reply': 'UAT reply' };

export const DuetDrafts: React.FC<{ drafts: DuetDraft[]; busy?: boolean; onSend: (id: string, pin: string) => void; onDismiss?: (id: string) => void }> = ({ drafts, busy = false, onSend, onDismiss }) => {
  const [pin, setPin] = useState('');
  const open = drafts.filter((draft) => draft.state !== 'sent');
  return (
    <section className="min-w-0 rounded-md border border-border bg-surface-0" aria-label="Teammate blockers">
      <h2 className="m-0 flex items-center gap-2 border-b border-border px-5 py-3 font-display text-base font-bold"><MessagesSquare size={16} aria-hidden="true" className="text-accent" />Teammate blockers</h2>
      {open.length === 0 && <p className="m-0 px-5 py-4 text-sm text-muted-foreground">No teammate blocker waits long enough for a nudge.</p>}
      {open.length > 0 && (
        <div className="flex max-h-72 flex-col gap-3 overflow-y-auto px-5 py-3">
          <Input aria-label="Master PIN to send a draft" className="w-40" type="password" autoComplete="off" placeholder="Master PIN" value={pin} onChange={(event) => setPin(event.target.value)} />
          <ul className="m-0 flex list-none flex-col gap-3 p-0">
            {open.map((draft) => (
              <li key={draft.id} className="flex flex-col gap-1.5 rounded-xs border border-border bg-surface-1 p-3">
                <p className="m-0 flex flex-wrap items-center gap-2 text-xs text-muted-foreground"><b className="font-mono text-[0.8rem] text-accent">{draft.ticketKey}</b><span>{KIND[draft.kind] ?? draft.kind}</span><span>{draft.channel === 'jira' ? 'Jira comment' : 'Discord thread'}</span></p>
                <p className="m-0 whitespace-pre-wrap text-sm text-secondary-foreground">{draft.text}</p>
                {draft.state === 'failed' && draft.result && <p className="m-0 text-xs text-status-conflict">{draft.result}</p>}
                <div className="flex gap-2"><Button size="sm" disabled={busy || pin.length === 0} aria-label={`Send draft for ${draft.ticketKey}`} onClick={() => { onSend(draft.id, pin); setPin(''); }}><Send size={14} aria-hidden="true" />Send</Button>{draft.state === 'failed' && onDismiss && <Button size="sm" variant="ghost" disabled={busy} aria-label={`Dismiss draft for ${draft.ticketKey}`} onClick={() => onDismiss(draft.id)}><X size={14} aria-hidden="true" />Dismiss</Button>}</div>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
};
