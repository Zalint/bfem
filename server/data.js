'use strict';
/* Lit data/data.js (le même fichier que le site) pour connaître les exercices. */

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
const sandbox = { window: {} };
vm.runInNewContext(fs.readFileSync(path.join(ROOT, 'data', 'data.js'), 'utf8'), sandbox);
const DATA = sandbox.window.BFEM_DATA;

const pc = DATA.pc;
const ALL_IDS = new Set();
Object.values(DATA).forEach((d) => d.exercises.forEach((e) => ALL_IDS.add(e.id)));

module.exports = {
  ROOT,
  ALL_IDS,
  PC: {
    byId: new Map(pc.exercises.map((e) => [e.id, e])),
    chapters: new Map(pc.chapters.map((c) => [c.id, c.title]))
  }
};
