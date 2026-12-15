import React, { useState } from 'react';
import { Plus } from 'lucide-react';
import { Badge, Button, Checkbox, Input } from '../components/ui';
import type { DuetPolicy } from './types';

export interface PolicyDraft { text: string; scope: string; priority: number; expiresAt: string | null }

const day = (iso: string) => new Date(iso).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });

const expired = (iso: string) => new Date(iso).getTime() <= Date.now();

export const DuetPolicyList: React.FC<{ policies: DuetPolicy[]; busy?: boolean; onToggle: (id: string, enabled: boolean) => void; onAdd: (draft: PolicyDraft) => void }> = ({ policies, busy = false, onToggle, onAdd }) => {
  const [text, setText] = useState('');
  const [scope, setScope] = useState('');
  const [priority, setPriority] = useState('0');
  const [expires, setExpires] = useState('');
  const submit = () => {
    onAdd({ text: text.trim(), scope: scope.trim(), priority: Number(priority) || 0, expiresAt: expires ? new Date(`${expires}T23:59:59+07:00`).toISOString() : null });
    setText('');
    setScope('');
    setPriority('0');
    setExpires('');
  };
  return (
    <div className="flex flex-col gap-3" aria-label="Policies">
      {policies.length === 0 && <p className="m-0 text-sm text-muted-foreground">No policy yet.</p>}
      <ul className="m-0 list-none p-0">
        {policies.map((policy) => (
          <li key={policy.id} className="flex items-start gap-3 border-b border-border py-2 last:border-b-0">
            <Checkbox aria-label={`Enable policy ${policy.text.slice(0, 40)}`} checked={policy.enabled} disabled={busy} onChange={(event) => onToggle(policy.id, event.target.checked)} />
            <div className="min-w-0 flex-1">
              <p className={`m-0 text-sm ${policy.enabled ? 'text-secondary-foreground' : 'text-muted-foreground line-through'}`}>{policy.text}</p>
              <p className="m-0 mt-1 flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                <Badge variant="neutral">{policy.scope === 'all' ? 'All tickets' : policy.scope}</Badge>
                <span>Priority {policy.priority}</span>
                <span>{policy.seeded ? 'Built in' : policy.source}</span>
                {policy.expiresAt && (expired(policy.expiresAt) ? <Badge variant="neutral">expired</Badge> : <span>Expires {day(policy.expiresAt)}</span>)}
              </p>
              {policy.informational && <p className="m-0 mt-1 text-xs text-muted-foreground">Shown to Duet; enforced by its own setting.</p>}
            </div>
          </li>
        ))}
      </ul>
      <div className="flex flex-col gap-2" aria-label="Add a policy">
        <Input aria-label="Policy text" placeholder="Write the rule" maxLength={1000} value={text} onChange={(event) => setText(event.target.value)} />
        <div className="flex flex-wrap gap-2">
          <Input aria-label="Policy scope" className="w-40" placeholder="all or a ticket" value={scope} onChange={(event) => setScope(event.target.value)} />
          <Input aria-label="Policy priority" className="w-24" type="number" min={0} max={100} value={priority} onChange={(event) => setPriority(event.target.value)} />
          <Input aria-label="Policy expiry" className="w-44" type="date" value={expires} onChange={(event) => setExpires(event.target.value)} />
          <Button variant="primary" size="sm" disabled={busy || !text.trim()} onClick={submit}><Plus size={14} aria-hidden="true" />Add policy</Button>
        </div>
      </div>
    </div>
  );
};
