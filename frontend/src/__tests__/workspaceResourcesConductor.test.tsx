import assert from 'node:assert/strict';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { ConductorSection } from '../components/ConductorSection';
import type { Conductor } from '../lib/workspaceResources';

const conductor: Conductor = {
  holding: true,
  reason: 'load 76 on 6 cores, new work starts under 15',
  slots: [
    { name: 'Heavy 1', holder: 'Task-QRD-1653', state: 'running' },
    { name: 'Heavy 2', holder: 'Task-QRD-1666', state: 'running' },
    { name: 'QA sandbox 1', holder: 'QA-QRD-1683', state: 'own Mongo/Redis' },
    { name: 'QA sandbox 2', holder: null, state: 'idle' },
  ],
  queue: 3,
  limits: 'max 2 heavy · 2 QA sandboxes · start under load 15',
  gates: 'BE before FE · latest QA run · impact check',
};

test('the Conductor section says it is holding new work and why, and lists the four slots', () => {
  const markup = renderToStaticMarkup(<ConductorSection conductor={conductor} />);
  assert.match(markup, /Holding new work · load 76 on 6 cores, new work starts under 15/);
  assert.equal((markup.match(/<li /g) ?? []).length, 4);
  assert.match(markup, /QA sandbox 2/);
  assert.match(markup, />Free</, 'an empty slot says Free');
  assert.match(markup, /Queue <b[^>]*>3<\/b> · max 2 heavy · 2 QA sandboxes/);
  assert.match(markup, /Gates: BE before FE/);
});

test('the Conductor section says new work is starting when nothing holds it, and hides an empty gates line', () => {
  const markup = renderToStaticMarkup(<ConductorSection conductor={{ ...conductor, holding: false, reason: '', gates: null }} />);
  assert.match(markup, /Starting new work/);
  assert.doesNotMatch(markup, /Holding new work/);
  assert.doesNotMatch(markup, /Gates:/);
});
