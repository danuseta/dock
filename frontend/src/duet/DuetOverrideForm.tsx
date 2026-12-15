import React, { useState } from 'react';
import { ShieldAlert } from 'lucide-react';
import { Button, Input } from '../components/ui';

export interface OverrideRequest { key: string; prNumber: number; reason: string; expectedSha: string; pin: string }
export interface OverrideBound { headSha: string; title: string }

export const DuetOverrideForm: React.FC<{ enabled: boolean; busy?: boolean; bound?: OverrideBound | null; onLookup?: (key: string, prNumber: number) => void; onSubmit: (request: OverrideRequest) => void }> = ({ enabled, busy = false, bound = null, onLookup, onSubmit }) => {
  const [key, setKey] = useState('');
  const [pr, setPr] = useState('');
  const [reason, setReason] = useState('');
  const [pin, setPin] = useState('');
  const [looked, setLooked] = useState('');
  const target = /^[A-Za-z][A-Za-z0-9]+-\d+$/.test(key.trim()) && Number.isInteger(Number(pr)) && Number(pr) > 0 ? `${key.trim().toUpperCase()}#${Number(pr)}` : '';
  const shown = bound && target && looked === target ? bound : null;
  const ready = enabled && !!shown && reason.trim().length > 0 && pin.length > 0;
  const lookup = () => { setLooked(target); onLookup?.(key.trim().toUpperCase(), Number(pr)); };
  const submit = () => {
    if (!shown) return;
    onSubmit({ key: key.trim().toUpperCase(), prNumber: Number(pr), reason: reason.trim(), expectedSha: shown.headSha, pin });
    setPin('');
  };
  return (
    <div className="flex flex-col gap-2" aria-label="Override approvals">
      {!enabled && <p className="m-0 text-xs text-muted-foreground">Switch on the owner override above to use this.</p>}
      <div className="flex flex-wrap gap-2">
        <Input aria-label="Override ticket" className="w-36" placeholder="Ticket" value={key} disabled={!enabled} onChange={(event) => setKey(event.target.value)} />
        <Input aria-label="Override pull request number" className="w-32" type="number" min={1} placeholder="PR number" value={pr} disabled={!enabled} onChange={(event) => setPr(event.target.value)} />
        <Button variant="ghost" size="sm" disabled={!enabled || !target || busy} onClick={lookup}>Find head</Button>
        <Input aria-label="Override reason" className="min-w-48 flex-1" placeholder="Why the approval count is waived" maxLength={300} value={reason} disabled={!enabled} onChange={(event) => setReason(event.target.value)} />
        <Input aria-label="Master PIN" className="w-32" type="password" autoComplete="off" placeholder="Master PIN" value={pin} disabled={!enabled} onChange={(event) => setPin(event.target.value)} />
        <Button variant="danger" size="sm" disabled={busy || !ready} onClick={submit}><ShieldAlert size={14} aria-hidden="true" />Merge without approvals</Button>
      </div>
      {shown && <p className="m-0 text-xs text-muted-foreground">Binds to <span className="font-mono">{shown.headSha.slice(0, 7)}</span> {shown.title}</p>}
    </div>
  );
};
