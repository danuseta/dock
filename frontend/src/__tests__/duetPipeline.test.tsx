import assert from 'node:assert/strict';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { DuetPipeline } from '../duet/DuetPipeline';
import { DuetDossierView } from '../duet/DuetDossierView';
import { DuetFeed } from '../duet/DuetFeed';
import { PIPELINE_COLUMNS, claimChip, claimsFor, groupPipeline } from '../duet/pipeline';
import type { DuetClaim, DuetDossier, DuetPipelineTicket } from '../duet/types';

const ticket = (key: string, state: string, over: Partial<DuetPipelineTicket> = {}): DuetPipelineTicket => ({ key, title: `Title ${key}`, state, since: '2026-12-03T10:00:00.000Z', reason: 'why', ...over });
const claim = (over: Partial<DuetClaim> = {}): DuetClaim => ({ id: 'c1', ticketKey: 'QRD-1001', text: 'FE is green', evidenceRef: null, verified: false, critic: null, at: '2026-12-03T10:00:00.000Z', ...over });

test('the pipeline has nine columns and holds blocked and held tickets together', () => {
  assert.equal(PIPELINE_COLUMNS.length, 9);
  const columns = groupPipeline([ticket('QRD-1001', 'blocked'), ticket('QRD-1002', 'held'), ticket('QRD-1003', 'qa')]);
  assert.deepEqual(columns.find((column) => column.id === 'blocked')?.tickets.map((row) => row.key), ['QRD-1001', 'QRD-1002']);
  assert.deepEqual(columns.find((column) => column.id === 'qa')?.tickets.map((row) => row.key), ['QRD-1003']);
});

test('the pipeline renders every column with its chips', () => {
  const markup = renderToStaticMarkup(<DuetPipeline tickets={[ticket('QRD-1001', 'build'), ticket('QRD-1002', 'held')]} onOpen={() => undefined} />);
  assert.equal(markup.match(/data-column=/g)?.length, 9);
  assert.match(markup, /Open dossier QRD-1001/);
  assert.match(markup, />Held</);
});

test('the dossier shows triage, decisions, attempts, the last QA run and the tested heads', () => {
  const dossier: DuetDossier = {
    ticketKey: 'QRD-1001', triage: { cause: 'environment', evidence: 'vite down', at: '2026-12-03T10:00:00.000Z' },
    decisions: [{ text: 'Keep the skip line', at: '2026-12-03T10:00:00.000Z' }], attempts: [{ what: 'rerun', result: 'passed', at: '2026-12-03T10:00:00.000Z' }],
    qaRunId: '20261203T085051Z', qaVerdict: 'REVISION', testedHeadBe: 'a91c2e0', testedHeadFe: '6a0be6ac5',
  };
  const markup = renderToStaticMarkup(<DuetDossierView dossier={dossier} />);
  for (const text of ['environment', 'vite down', 'Keep the skip line', 'rerun', '20261203T085051Z', 'REVISION', 'a91c2e0', '6a0be6ac5']) assert.match(markup, new RegExp(text));
});

test('an empty dossier says what is missing', () => {
  const markup = renderToStaticMarkup(<DuetDossierView dossier={{ ticketKey: 'QRD-1001', triage: null, decisions: [], attempts: [], qaRunId: null, qaVerdict: null, testedHeadBe: null, testedHeadFe: null }} />);
  assert.match(markup, /No triage yet/);
  assert.match(markup, /No QA run yet/);
  assert.match(markup, /unknown/);
});

test('a claim is verified, corrected or unconfirmed', () => {
  assert.equal(claimChip(claim({ verified: true, critic: 'ok' })), 'verified');
  assert.equal(claimChip(claim({ critic: 'corrected' })), 'corrected');
  assert.equal(claimChip(claim({ critic: 'rejected' })), 'unconfirmed');
  assert.equal(claimChip(claim()), 'unconfirmed');
});

test('only the claims quoted in a message belong to it', () => {
  const message = { text: 'Note: FE is green now.', at: '2026-12-03T10:01:00.000Z' };
  assert.deepEqual(claimsFor(message, [claim(), claim({ id: 'c2', text: 'BE is red' })]).map((row) => row.id), ['c1']);
});

test('a claim from another time does not land on a message that quotes the same words', () => {
  const message = { text: 'Note: FE is green now.', at: '2026-12-03T10:01:00.000Z' };
  assert.deepEqual(claimsFor(message, [claim({ id: 'old', at: '2026-12-03T08:00:00.000Z' }), claim({ id: 'near', at: '2026-12-03T10:05:00.000Z' })]).map((row) => row.id), ['near']);
});

test('the feed lists what Duet did and shows no Undo yet', () => {
  const markup = renderToStaticMarkup(<DuetFeed items={[{ id: 'a1', kind: 'Moved to UAT CHECK', ticketKey: 'QRD-1001', result: 'ok', at: '2026-12-03T10:00:00.000Z', undoable: false }]} />);
  assert.match(markup, /Done for you/);
  assert.match(markup, /Moved to UAT CHECK/);
  assert.doesNotMatch(markup, /Undo/);
});
