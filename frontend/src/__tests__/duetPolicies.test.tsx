import assert from 'node:assert/strict';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { DuetDigest } from '../duet/DuetDigest';
import { DuetOverrideForm } from '../duet/DuetOverrideForm';
import { DuetPolicyList } from '../duet/DuetPolicyList';
import type { DuetDigestBucket, DuetPolicy } from '../duet/types';

const policy = (over: Partial<DuetPolicy> = {}): DuetPolicy => ({ id: 'p1', scope: 'all', text: 'The QA slot is single', priority: 60, expiresAt: null, source: 'owner', enabled: true, seeded: true, informational: true, ...over });

test('the policy list shows scope, priority, origin and expiry, and a disabled rule is struck', () => {
  const markup = renderToStaticMarkup(<DuetPolicyList policies={[policy(), policy({ id: 'p2', scope: 'QRD-1001', text: 'Ask first', enabled: false, seeded: false, expiresAt: '2026-12-30T00:00:00.000Z' })]} onToggle={() => undefined} onAdd={() => undefined} />);
  assert.match(markup, /The QA slot is single/);
  assert.match(markup, /All tickets/);
  assert.match(markup, /Built in/);
  assert.match(markup, /QRD-1001/);
  assert.match(markup, /Expires/);
  assert.match(markup, /line-through/);
  assert.match(markup, /aria-label="Policy expiry"/);
});

test('an empty policy list says so and the add button waits for a text', () => {
  const markup = renderToStaticMarkup(<DuetPolicyList policies={[]} onToggle={() => undefined} onAdd={() => undefined} />);
  assert.match(markup, /No policy yet/);
  assert.match(markup, /<button[^>]*disabled[^>]*>.*Add policy/);
});

test('the digest groups L2 items by window with the ticket as a button', () => {
  const buckets: DuetDigestBucket[] = [{ from: '2026-12-12T01:00:00.000Z', to: '2026-12-12T03:00:00.000Z', items: [{ id: 'a', at: '2026-12-12T01:30:00.000Z', text: 'QRD-1001 waits on CI\nmore', ticketKey: 'QRD-1001' }, { id: 'b', at: '2026-12-12T01:10:00.000Z', text: 'plain note', ticketKey: null }] }];
  const markup = renderToStaticMarkup(<DuetDigest buckets={buckets} onOpen={() => undefined} />);
  assert.equal(markup.match(/aria-label="Digest \d/g)?.length, 1);
  assert.match(markup, /aria-label="Open QRD-1001"/);
  assert.match(markup, /plain note/);
  assert.doesNotMatch(markup, /more/);
  assert.match(renderToStaticMarkup(<DuetDigest buckets={[]} onOpen={() => undefined} />), /Nothing waits in the digest/);
});

test('the override form is locked until the setting is on and never prefills the PIN', () => {
  const off = renderToStaticMarkup(<DuetOverrideForm enabled={false} onSubmit={() => undefined} />);
  assert.match(off, /Switch on the owner override/);
  assert.equal(off.match(/<input[^>]*disabled/g)?.length, 4);
  const on = renderToStaticMarkup(<DuetOverrideForm enabled onSubmit={() => undefined} />);
  assert.doesNotMatch(on, /Switch on the owner override/);
  assert.match(on, /type="password"[^>]*autoComplete="off"|autoComplete="off"[^>]*type="password"/);
  assert.match(on, /Find head/);
  assert.doesNotMatch(on, /Binds to/);
  assert.match(on, /<button[^>]*disabled[^>]*>.*Merge without approvals/);
});

test('an informational seeded rule says it is enforced by its own setting and an expired rule says expired', () => {
  const markup = renderToStaticMarkup(<DuetPolicyList policies={[policy(), policy({ id: 'p2', informational: false, text: 'A GUESS answer cites the AC', expiresAt: '2020-01-01T00:00:00.000Z' })]} onToggle={() => undefined} onAdd={() => undefined} />);
  assert.equal(markup.match(/Shown to Duet; enforced by its own setting\./g)?.length, 1);
  assert.match(markup, />expired</);
  assert.doesNotMatch(markup, /Expires 01 Jan 2020/);
});
