// Bannerfall Tactics — entry program (Node 22, standard library only).
//
// The game itself is the static site under game/ (index.html plus ES modules,
// no build step, no network requests): a turn-based tactics campaign of five
// heroes against the Ash Warlord across three maps. This program hands the
// entry in: it copies game/ and screenshots/ from beside this file to /output
// and writes /output/dossier.json, the summary the judge reads, using the
// vendored make.fun library in vendor/makefun-game.ts (unchanged).
//
// Play locally:  node serve.ts        then open http://localhost:8080
// Test locally:  MAKEFUN_OUTPUT_DIR=/tmp/tactics-out node main.ts

import { cpSync, existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildDossier, DossierError, type DossierCaps } from './vendor/makefun-game.ts';

const here = fileURLToPath(new URL('.', import.meta.url));
const out = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

// Preflight: fail loudly here rather than hand in an entry the judge refuses.
if (!existsSync(join(here, 'game', 'index.html'))) {
  console.error('main.ts: game/index.html is missing — nothing to hand in.');
  process.exit(1);
}
const shotCount = existsSync(join(here, 'screenshots'))
  ? readdirSync(join(here, 'screenshots')).filter((n) => !n.startsWith('.')).length
  : 0;
if (shotCount < 3 || shotCount > 4) {
  console.error(`main.ts: screenshots/ holds ${shotCount} images; the entry needs 3 or 4.`);
  process.exit(1);
}

mkdirSync(out, { recursive: true });
cpSync(join(here, 'game'), join(out, 'game'), { recursive: true });
mkdirSync(join(out, 'screenshots'), { recursive: true });
if (existsSync(join(here, 'screenshots'))) {
  cpSync(join(here, 'screenshots'), join(out, 'screenshots'), { recursive: true });
}

// The scorer's caps: at most 4 screenshots of 256 KiB each, a bounded game/
// tree, and a bounded dossier text. Passing them here means a local run
// refuses exactly what the grader would refuse.
const caps: DossierCaps = {
  text_max_bytes: 163840,
  screenshots: { max: 4, max_bytes: 262144 },
  game_max_files: 993,
  game_max_bytes: 50331648,
  game_path_max_bytes: 1000,
};

try {
  const dossier = buildDossier(out, caps);
  writeFileSync(join(out, 'dossier.json'), dossier);
  console.log(
    `Bannerfall Tactics: game/, ${shotCount} screenshots and dossier.json ` +
    `(${(dossier.length / 1024).toFixed(1)} KiB) written to ${out}`,
  );
} catch (err) {
  if (!(err instanceof DossierError)) throw err;
  console.error(`main.ts: no dossier.json written: ${err.message}`);
  process.exitCode = 1;
}
