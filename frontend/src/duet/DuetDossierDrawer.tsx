import React from 'react';
import { useQuery } from '@apollo/client';
import { X } from 'lucide-react';
import { Dialog, IconButton } from '../components/ui';
import { GET_DUET_DOSSIER } from '../graphql/queries';
import { DuetDossierView } from './DuetDossierView';
import type { DuetDossier } from './types';

export const DuetDossierDrawer: React.FC<{ ticketKey: string | null; onClose: () => void }> = ({ ticketKey, onClose }) => {
  const { data, loading, error } = useQuery<{ duetDossier: DuetDossier }>(GET_DUET_DOSSIER, { variables: { key: ticketKey }, skip: !ticketKey });
  return (
    <Dialog open={!!ticketKey} onClose={onClose} labelledBy="duet-dossier-title" className="m-0 ml-auto h-dvh w-[min(440px,100vw)] p-0">
      <aside className="flex h-full flex-col overflow-y-auto border-l border-border bg-surface-0 p-5" aria-label="Ticket dossier">
        <header className="mb-4 flex items-center justify-between gap-3">
          <h2 id="duet-dossier-title" className="font-display text-base font-bold">Dossier <span className="font-mono text-accent">{ticketKey}</span></h2>
          <IconButton aria-label="Close dossier" onClick={onClose}><X size={16} aria-hidden="true" /></IconButton>
        </header>
        {loading && !data && <p className="text-sm text-muted-foreground" role="status">Loading the dossier…</p>}
        {error && <p className="text-sm text-status-conflict" role="alert">The dossier failed to load: {error.message}</p>}
        {data && <DuetDossierView dossier={data.duetDossier} />}
      </aside>
    </Dialog>
  );
};
