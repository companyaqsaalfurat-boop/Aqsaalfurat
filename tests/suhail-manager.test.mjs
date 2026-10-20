import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

const office = readFileSync(new URL('../bot/cloudflare/office.html', import.meta.url), 'utf8');
const worker = readFileSync(new URL('../bot/single/worker.js', import.meta.url), 'utf8');

test('manager page provides quiet tender idle mode and a distinct Suhail conversation stage', () => {
  for (const pattern of [/id="suhail-manager"/, /class="suhail-surface"/, /data-state="idle"/, /id="suhail-featured-tender"/, /id="suhail-mic"/, /prefers-reduced-motion/]) {
    assert.ok(pattern.test(office), `missing manager UI contract ${pattern}`);
  }
  for (const state of ['idle','listening','understanding','speaking','working','approval','clarify','error']) {
    assert.ok(office.includes(`${state}:"`), `missing Suhail state ${state}`);
  }
});

test('manager speech uses local browser synthesis and exposes unavailable voice clearly', () => {
  for (const pattern of [/speechSynthesis/, /SpeechSynthesisUtterance/, /ar-IQ/i, /الصوت مو متاح/]) {
    assert.ok(pattern.test(office), `missing browser speech contract ${pattern}`);
  }
});

test('manager inline JavaScript parses before generating the Worker bundle', () => {
  const inline = office.match(/<script>\s*([\s\S]*?)<\/script>/);
  assert.ok(inline, 'missing office inline script');
  assert.doesNotThrow(() => new vm.Script(inline[1]), 'office inline script must be valid JavaScript');
});

test('generated Worker embeds the manager page from its source', () => {
  assert.ok(worker.includes('suhail-manager'), 'rebuild bot/single/worker.js from office.html');
});
