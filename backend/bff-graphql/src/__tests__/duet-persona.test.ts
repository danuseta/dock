import assert from 'node:assert/strict';
import test from 'node:test';
import { DEFAULT_DUET_PERSONA, PERSONA_GUARD, personaRules, readPersona, validatePersona } from '../integrations/duet-persona';

test('the default persona adds no rule, so the prompt stays as it was', () => {
  assert.deepEqual(readPersona(null), DEFAULT_DUET_PERSONA);
  assert.deepEqual(readPersona('not json'), DEFAULT_DUET_PERSONA);
  assert.deepEqual(personaRules(DEFAULT_DUET_PERSONA), []);
});

test('a named persona with a voice and rules becomes owner rules behind the guard line', () => {
  const persona = validatePersona({ name: ' Jarvis ', voice: 'formal, bahasa Inggris', rules: ['Panggil developer "boss"', '  '] });
  assert.deepEqual(persona, { name: 'Jarvis', voice: 'formal, bahasa Inggris', rules: ['Panggil developer "boss"'] });
  assert.deepEqual(personaRules(persona), [PERSONA_GUARD, 'Namamu Jarvis; sebut dirimu begitu di pesan ke developer.', 'Gaya bahasa: formal, bahasa Inggris', 'Panggil developer "boss"']);
  assert.deepEqual(readPersona(JSON.stringify(persona)), persona);
});

test('a persona without a name, with a long voice or too many rules is refused', () => {
  assert.throws(() => validatePersona({ name: ' ' }), /needs a name/);
  assert.throws(() => validatePersona({ name: 'X', voice: 'v'.repeat(301) }), /at most 300/);
  assert.throws(() => validatePersona({ name: 'X', rules: Array.from({ length: 7 }, (_, index) => `rule ${index}`) }), /At most 6/);
  assert.throws(() => validatePersona({ name: 'X', rules: [1] }), /list of text/);
});
