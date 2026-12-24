import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { Candle, StructureStateKey } from '../../src/workstation/structure-engine';

/** Builds, feeds and reads `engine.cpp`. See that file for what it is and is not. */

export interface SideRead {
  vwap: boolean | null;
  ob: 'none' | 'fresh' | 'touched';
  bos: boolean;
  fvg: 'none' | 'open' | 'filled';
  sweep: boolean;
  retest: 0 | 1 | 2;
  state: StructureStateKey;
  zoneFormedAt: number | null;
}

/** What the live scan would have read once this candle closed. Null: too few candles. */
export type StructureRead = { atr: number; bull: SideRead; bear: SideRead } | null;

const SOURCE = join(__dirname, 'engine.cpp');
/** Inside the checkout, not the shared temp folder, where another user of the computer could leave a program under our name. */
const BUILDS = resolve(__dirname, '../../../../node_modules/.cache/structure-history');
const CANDLE_BYTES = 48;
const READ_BYTES = 48;
const OB = ['none', 'fresh', 'touched'] as const;
const FVG = ['none', 'open', 'filled'] as const;
const STATE = ['no-zone', 'fresh-untested', 'retest-in-progress', 'retested', 'zone-broken'] as const;

/** Compiles the engine once per version of its source and returns the program's path. */
export function buildEngine(): string {
  const version = createHash('sha256').update(readFileSync(SOURCE)).digest('hex').slice(0, 16);
  const dir = join(BUILDS, version);
  const program = join(dir, process.platform === 'win32' ? 'engine.exe' : 'engine');
  if (existsSync(program)) return program;
  mkdirSync(dir, { recursive: true });
  // Built under a name of its own first, so a build cut short is never run.
  const building = join(dir, `${process.pid}-${process.platform === 'win32' ? 'engine.exe' : 'engine'}`);
  if (process.platform === 'win32') compileWithVisualStudio(dir, building);
  else {
    // No fused multiply-add: it rounds once where JavaScript rounds twice.
    execFileSync(process.env.CXX ?? 'c++', ['-O2', '-std=c++17', '-ffp-contract=off', '-pthread', SOURCE, '-o', building], { stdio: 'pipe' });
  }
  renameSync(building, program);
  return program;
}

function compileWithVisualStudio(dir: string, program: string): void {
  const vswhere = join(process.env['ProgramFiles(x86)'] ?? 'C:\\Program Files (x86)', 'Microsoft Visual Studio', 'Installer', 'vswhere.exe');
  const wanted = ['-latest', '-products', '*', '-requires', 'Microsoft.VisualStudio.Component.VC.Tools.x86.x64', '-property', 'installationPath'];
  const home = existsSync(vswhere) ? execFileSync(vswhere, wanted, { encoding: 'utf8' }).trim() : '';
  if (!home) throw new Error('No C++ compiler found. Install the "Desktop development with C++" part of Visual Studio.');
  const script = join(dir, 'build.cmd');
  writeFileSync(
    script,
    [
      '@echo off',
      `call "${join(home, 'VC', 'Auxiliary', 'Build', 'vcvars64.bat')}" >nul || exit /b 1`,
      `cl /nologo /O2 /EHsc /std:c++17 /fp:precise "${SOURCE}" /Fo"${dir}\\\\" /Fe"${program}"`,
    ].join('\r\n'),
  );
  execFileSync('cmd.exe', ['/d', '/c', script], { stdio: 'pipe' });
}

/** Runs the engine over each stock's candles (cleaned by `closedCandles`, oldest first). */
export async function readHistory(stocks: ReadonlyArray<ReadonlyArray<Candle>>): Promise<StructureRead[][]> {
  const program = spawn(buildEngine(), [], { stdio: ['pipe', 'pipe', 'pipe'] });
  const chunks: Buffer[] = [];
  let complaint = '';
  program.stdout.on('data', (c: Buffer) => chunks.push(c));
  program.stderr.on('data', (c: Buffer) => (complaint += c));
  const ended = new Promise<number | null>((resolve, reject) => program.once('error', reject).once('close', resolve));
  // A program that stops early closes its input; its exit code below says why.
  program.stdin.on('error', () => undefined);
  program.stdin.end(encode(stocks));
  const code = await ended;
  const out = Buffer.concat(chunks);
  const expected = stocks.reduce((n, s) => n + s.length, 0) * READ_BYTES;
  if (code !== 0 || out.length !== expected) {
    throw new Error(`The structure engine failed (exit ${code}, ${out.length} of ${expected} bytes). ${complaint}`.trim());
  }
  let at = 0;
  return stocks.map((s) => s.map(() => decode(out, (at += READ_BYTES) - READ_BYTES)));
}

function encode(stocks: ReadonlyArray<ReadonlyArray<Candle>>): Buffer {
  const out = Buffer.allocUnsafe(4 + stocks.reduce((n, s) => n + 4 + s.length * CANDLE_BYTES, 0));
  let at = out.writeInt32LE(stocks.length, 0);
  for (const candles of stocks) {
    at = out.writeInt32LE(candles.length, at);
    for (const c of candles) for (const value of [c.t, c.o, c.h, c.l, c.c, c.v]) at = out.writeDoubleLE(value, at);
  }
  return out;
}

function decode(b: Buffer, at: number): StructureRead {
  if (b.readDoubleLE(at) === 0) return null;
  return { atr: b.readDoubleLE(at + 8), bull: decodeSide(b, at + 16), bear: decodeSide(b, at + 32) };
}

function decodeSide(b: Buffer, at: number): SideRead {
  const formedAt = b.readDoubleLE(at + 8);
  return {
    vwap: b[at] === 0 ? null : b[at] === 2,
    ob: OB[b[at + 1]],
    bos: b[at + 2] === 1,
    fvg: FVG[b[at + 3]],
    sweep: b[at + 4] === 1,
    retest: b[at + 5] as 0 | 1 | 2,
    state: STATE[b[at + 6]],
    zoneFormedAt: formedAt === 0 ? null : formedAt,
  };
}
