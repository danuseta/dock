import React from 'react';
import type { DuetDossier } from './types';

const heading = 'm-0 mb-1.5 text-xs font-semibold text-muted-foreground';
const when = (iso: string) => new Date(iso).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

export const DuetDossierView: React.FC<{ dossier: DuetDossier }> = ({ dossier }) => (
  <div className="grid gap-4 text-sm">
    <section aria-label="Triage">
      <h3 className={heading}>Triage</h3>
      {dossier.triage ? <p className="m-0 text-secondary-foreground"><b className="font-semibold text-foreground">{dossier.triage.cause}</b> · {dossier.triage.evidence}</p> : <p className="m-0 text-muted-foreground">No triage yet.</p>}
    </section>
    <section aria-label="Decisions">
      <h3 className={heading}>Decisions</h3>
      {dossier.decisions.length === 0 && <p className="m-0 text-muted-foreground">No decisions recorded.</p>}
      <ul className="m-0 grid list-none gap-1 p-0">{dossier.decisions.map((item, index) => <li key={index} className="text-secondary-foreground">{item.text} <span className="text-muted-foreground">· {when(item.at)}</span></li>)}</ul>
    </section>
    <section aria-label="Attempts">
      <h3 className={heading}>Attempts</h3>
      {dossier.attempts.length === 0 && <p className="m-0 text-muted-foreground">No attempts recorded.</p>}
      <ul className="m-0 grid list-none gap-1 p-0">{dossier.attempts.map((item, index) => <li key={index} className="text-secondary-foreground">{item.what} <span className="text-muted-foreground">· {item.result} · {when(item.at)}</span></li>)}</ul>
    </section>
    <section aria-label="Last QA run">
      <h3 className={heading}>Last QA run</h3>
      {dossier.qaRunId ? <p className="m-0 text-secondary-foreground"><span className="font-mono text-foreground">{dossier.qaRunId}</span> · {dossier.qaVerdict ?? 'no verdict yet'}</p> : <p className="m-0 text-muted-foreground">No QA run yet.</p>}
      <p className="m-0 mt-1.5 text-secondary-foreground">Tested HEAD BE <span className="font-mono text-foreground">{dossier.testedHeadBe ?? 'unknown'}</span></p>
      <p className="m-0 text-secondary-foreground">Tested HEAD FE <span className="font-mono text-foreground">{dossier.testedHeadFe ?? 'unknown'}</span></p>
    </section>
  </div>
);
