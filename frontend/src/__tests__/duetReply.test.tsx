import assert from 'node:assert/strict';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { DuetMessageItem, DuetQuoteView } from '../duet/DuetMessageItem';
import { messageAnchor, quoteAuthor, quoteLine, quoteOf, type DuetMessage } from '../duet/types';

const message = (over: Partial<DuetMessage> = {}): DuetMessage => ({ id: 'd1', role: 'duet', level: 'info', text: 'Ditahan gate', at: '2026-12-05T14:11:00+07:00', resolved: null, unseen: false, actions: [], ...over });
const asked = { id: 'u1', role: 'user', text: '1690 kenapa belum di-merge?\nkan udah ada approval', at: '2026-12-05T14:05:00+07:00' };

test('a Duet answer shows the quoted owner message on top, as a button that jumps to it', () => {
  const markup = renderToStaticMarkup(<DuetMessageItem message={message({ replyTo: asked })} onAct={() => undefined} onJump={() => undefined} />);
  assert.match(markup, /<button type="button"[^>]*data-quote="u1"/);
  assert.match(markup, /You · \d\d:\d\d/);
  assert.match(markup, /1690 kenapa belum di-merge\? kan udah ada approval/);
  assert.match(markup, /bg-accent/);
  assert.ok(markup.indexOf('data-quote') < markup.indexOf('Ditahan gate'));
  assert.match(markup, new RegExp(`id="${messageAnchor('d1')}"`));
});

test('an owner reply to a Duet message shows the quote inside the bubble with the Duet colour', () => {
  const markup = renderToStaticMarkup(<DuetMessageItem message={message({ id: 'u2', role: 'user', text: 'escalated kenapa?', replyTo: { id: 'd0', role: 'duet', text: 'QA UAT selesai buat **QRD-1**', at: '2026-12-05T14:08:00+07:00' } })} onAct={() => undefined} onJump={() => undefined} />);
  assert.match(markup, /Duet · \d\d:\d\d/);
  assert.match(markup, />QA UAT selesai buat QRD-1</);
  assert.match(markup, /style="background:/);
  assert.match(markup, /border-accent\/30[^"]*"><button/);
});

test('event reports and old messages have no quote, and the Reply button shows only with a handler', () => {
  const plain = renderToStaticMarkup(<DuetMessageItem message={message()} onAct={() => undefined} />);
  assert.doesNotMatch(plain, /data-quote/);
  assert.doesNotMatch(plain, />Reply</);
  const replyable = renderToStaticMarkup(<DuetMessageItem message={message()} onAct={() => undefined} onReply={() => undefined} />);
  assert.match(replyable, /<svg[^>]*lucide-reply[^>]*>.*<\/svg>Reply<\/button>/);
  const owner = renderToStaticMarkup(<DuetMessageItem message={message({ role: 'user' })} onAct={() => undefined} onReply={() => undefined} />);
  assert.match(owner, />Reply<\/button>/);
});

test('the composer draft quote is not a link and the helpers build one line from the message', () => {
  const draft = renderToStaticMarkup(<DuetQuoteView quote={asked} />);
  assert.match(draft, /^<span/);
  assert.doesNotMatch(draft, /<button/);
  assert.deepEqual(quoteOf(message({ table: null, replyTo: asked })), { id: 'd1', role: 'duet', text: 'Ditahan gate', at: '2026-12-05T14:11:00+07:00' });
  assert.equal(quoteAuthor({ role: 'user' }), 'You');
  assert.equal(quoteAuthor({ role: 'duet' }), 'Duet');
  assert.equal(quoteLine('**Inti**\n- pakai `wt.sh`'), 'Inti - pakai wt.sh');
});
