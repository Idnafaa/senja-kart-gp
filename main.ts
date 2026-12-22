// Senja Kart GP — the make.fun entry program (Node standard library only).
//
// The actual game lives in game/: a self-contained, offline, top-down
// kart racer (eight karts, three laps, drift mini-turbo, item crates,
// a dirt shortcut, two circuits) written as plain static files. This
// program stages that folder plus screenshots/ into the output
// directory and asks the vendored make.fun library to build
// dossier.json, the summary a judge reads before playing.
//
// Local check, outside the grader container:
//   mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts

import { cpSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { closeSync, lstatSync, openSync, readdirSync, readSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildDossier, DOSSIER_MAX_BYTES, DOSSIER_MAX_IMAGES } from './vendor/makefun-game.ts';
import { DossierError, GAME_PATH_MAX_BYTES, INDEX_HTML_MAX_BYTES } from './vendor/makefun-game.ts';
import type { DossierCaps } from './vendor/makefun-game.ts';

const repoRoot = fileURLToPath(new URL('.', import.meta.url));
const outputDir = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

// Stage the playable folder first, then the four judge screenshots.
mkdirSync(outputDir, { recursive: true });
cpSync(join(repoRoot, 'game'), join(outputDir, 'game'), { recursive: true });
mkdirSync(join(outputDir, 'screenshots'), { recursive: true });
const shotsSource = join(repoRoot, 'screenshots');
if (existsSync(shotsSource)) {
  cpSync(shotsSource, join(outputDir, 'screenshots'), { recursive: true });
}

// Caps the scorer applies (reference/gate.json). Only text_max_bytes
// shapes the dossier bytes; the rest let this program refuse, up front,
// an entry the scorer would refuse anyway: over 4 screenshots or one
// over 256 KiB, over 993 entries in game/, over 48 MiB of game files,
// or a game/ path longer than 1000 bytes.
const scorerCaps: DossierCaps = {
  text_max_bytes: 163840,
  screenshots: { max: 4, max_bytes: 262144 },
  game_max_files: 993,
  game_max_bytes: 50331648,
  game_path_max_bytes: 1000,
};

try {
  const dossier = buildDossier(outputDir, scorerCaps);
  writeFileSync(join(outputDir, 'dossier.json'), dossier);
} catch (error) {
  if (!(error instanceof DossierError)) throw error;
  // buildDossier stops at the first problem it meets; the report below
  // lists every refusal at once, which is what you want in a local run
  // (the grader never shows you this output).
  console.error(describeRefusals(outputDir, 'game', scorerCaps, error));
  process.exitCode = 1;
}

// ---- refusal reporting (the same block every make.fun game/app kit ships,
// ---- reworded here; behaviour and messages match the kit original) ----

/**
 * Collect every reason buildDossier would refuse `dir` under `caps`,
 * one line per reason, instead of stopping at the first. `root` is the
 * folder the kit hands in ('game' here). Reads directory listings and
 * the first 8 bytes of each screenshot, nothing else.
 */
function collectRefusals(dir: string, root: 'game' | 'app', caps: DossierCaps): string[] {
  const problems: string[] = [];
  const fmt = (value: number): string => value.toLocaleString('en-US');
  const capValue = (kind: 'max_files' | 'max_bytes' | 'path_max_bytes'): number | undefined =>
    (caps as unknown as Record<string, number | undefined>)[`${root}_${kind}`];
  const isDir = (path: string): boolean => {
    try { return lstatSync(path).isDirectory(); } catch { return false; }
  };
  const listDir = (path: string, shown: string) => {
    try {
      return readdirSync(path, { withFileTypes: true });
    } catch {
      problems.push(`dossier: ${shown} cannot be read`);
      return [];
    }
  };

  // Walk the game tree the way buildDossier does: files, folders and
  // links all count as entries, and file sizes are summed.
  const treeRoot = join(dir, root);
  const entryCap = capValue('max_files') ?? Infinity;
  const byteCap = capValue('max_bytes') ?? Infinity;
  const pathCap = capValue('path_max_bytes') ?? GAME_PATH_MAX_BYTES;
  if (!isDir(treeRoot)) {
    problems.push(`dossier: ${root}/ is missing or not a directory (it is a directory of static files, its index.html at its root)`);
  } else {
    const files: { path: string; bytes: number }[] = [];
    const folders: string[] = [];
    const overLong: string[] = [];
    const perTopFolder = new Map<string, number>();
    let entryCount = 0;
    const pending: string[] = [''];
    while (pending.length > 0) {
      const rel = pending.pop()!;
      const shown = rel === '' ? `${root}/` : `${root}/${rel}/`;
      for (const entry of listDir(rel === '' ? treeRoot : join(treeRoot, rel), shown)) {
        const path = rel === '' ? entry.name : `${rel}/${entry.name}`;
        const pathBytes = Buffer.byteLength(path);
        if (pathBytes > pathCap) {
          overLong.push(`dossier cap: ${root}/${path} is a path of ${fmt(pathBytes)} bytes (max ${fmt(pathCap)})`);
        }
        entryCount++;
        const stat = lstatSync(join(treeRoot, path));
        if (stat.isDirectory()) { folders.push(path); pending.push(path); }
        else if (stat.isFile()) files.push({ path, bytes: stat.size });
        else problems.push(`dossier: ${root}/${path} is a symbolic link or special file (${root}/ holds plain files and directories only)`);
        if (rel !== '') {
          const top = path.split('/')[0]!;
          perTopFolder.set(top, (perTopFolder.get(top) ?? 0) + 1);
        }
      }
    }
    problems.push(...overLong.slice(0, 5));
    if (overLong.length > 5) {
      problems.push(`dossier cap: ... and ${fmt(overLong.length - 5)} more paths under ${root}/ over ${fmt(pathCap)} bytes`);
    }
    if (entryCount > entryCap) {
      const busiest = [...perTopFolder].sort((a, b) => b[1] - a[1]).slice(0, 3)
        .map(([top, count]) => `${root}/${top}/ (${fmt(count)})`);
      problems.push(`dossier cap: ${root}/ has ${fmt(entryCount)} files and directories (max ${fmt(entryCap)})${busiest.length > 0 ? `; the most in ${busiest.join(', ')}` : ''}`);
    }
    const totalBytes = files.reduce((sum, f) => sum + f.bytes, 0);
    if (totalBytes > byteCap) {
      const biggest = [...files].sort((a, b) => b.bytes - a.bytes).slice(0, 3)
        .map((f) => `${root}/${f.path} (${fmt(f.bytes)} bytes)`);
      problems.push(`dossier cap: ${root}/'s files come to ${fmt(totalBytes)} bytes (max ${fmt(byteCap)}); the largest: ${biggest.join(', ')}`);
    }
    const indexPage = files.find((f) => f.path === 'index.html');
    if (folders.includes('index.html')) problems.push(`dossier: ${root}/index.html is a directory, not the page`);
    else if (indexPage === undefined) problems.push(`dossier: ${root}/index.html is missing (the page a browser opens, at ${root}/'s root)`);
    else if (indexPage.bytes > INDEX_HTML_MAX_BYTES) {
      problems.push(`dossier cap: ${root}/index.html is ${fmt(indexPage.bytes)} bytes (max ${fmt(INDEX_HTML_MAX_BYTES)})`);
    }
  }

  // Screenshots: plain files not starting with '.', in name order.
  const shotsDir = join(dir, 'screenshots');
  const shotCap = Math.min(caps.screenshots?.max ?? DOSSIER_MAX_IMAGES, DOSSIER_MAX_IMAGES);
  const shotByteCap = Math.min(caps.screenshots?.max_bytes ?? DOSSIER_MAX_BYTES, DOSSIER_MAX_BYTES);
  if (!isDir(shotsDir)) {
    problems.push('dossier: screenshots/ is missing or not a directory (it holds your PNG or JPEG screenshots, the first by name the cover)');
  } else {
    const names = listDir(shotsDir, 'screenshots/')
      .filter((e) => e.isFile() && !e.name.startsWith('.'))
      .map((e) => e.name)
      .sort();
    if (names.length === 0) problems.push('dossier: screenshots/ holds no image (the first by name is the cover)');
    if (names.length > shotCap) {
      problems.push(`dossier cap: screenshots/ has ${fmt(names.length)} files (max ${fmt(shotCap)}): ${names.join(', ')}`);
    }
    const pngMagic = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    for (const name of names) {
      const path = join(shotsDir, name);
      if (!/^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$/.test(name)) {
        problems.push(`dossier: screenshots/${name}: a name is letters, digits and . _ -, 1 to 128 characters, not starting with . or -`);
      }
      const size = lstatSync(path).size;
      if (size > shotByteCap) {
        problems.push(`dossier cap: screenshots/${name} is ${fmt(size)} bytes (max ${fmt(shotByteCap)})`);
      }
      const head = Buffer.alloc(8);
      const fd = openSync(path, 'r');
      try { readSync(fd, head, 0, 8, 0); } finally { closeSync(fd); }
      const looksPng = head.equals(pngMagic);
      const looksJpeg = head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff;
      if (!looksPng && !looksJpeg) {
        problems.push(`dossier: screenshots/${name} is neither a PNG nor a JPEG (screenshots/ holds only the images: keep a file such as shots.json beside it)`);
      }
    }
  }
  return problems;
}

/** The stderr text when buildDossier refuses: every refusal, then its own words. */
function describeRefusals(dir: string, root: 'game' | 'app', caps: DossierCaps, err: Error): string {
  let found: string[] = [];
  try {
    found = collectRefusals(dir, root, caps);
  } catch {
    // Something vanished mid-walk; buildDossier's message still stands.
  }
  if (found.length === 0) return `main.ts: no dossier.json written: ${err.message}`;
  const header = `main.ts: no dossier.json written: buildDossier refuses this entry (${found.length === 1 ? '1 reason' : `${found.length} reasons`}):`;
  const lines = found.map((line) => `  ${line}`);
  return [header, ...lines, `(buildDossier stopped at the first it met: ${err.message})`].join('\n');
}
