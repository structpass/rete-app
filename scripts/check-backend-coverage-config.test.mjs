/**
 * d1352: backend の coverage の床が「設定はあるが効いていない」状態へ戻らないように固定する。
 *
 * 実測（2026-11-18・変更前の main）:
 *   - `test:cov` が `All files 0/0` のまま EXIT=0 で終わり、coverageThreshold を一度も判定しなかった。
 *   - 真因は coverage provider。既定の babel は ts-jest が変換した TS の行を計上できず 0/0 になる。
 *     `coverageProvider: "v8"` を足すと同じツリーで数値が出る（94.83 / 92.98 / 87.88 / 94.83）。
 *   - collectCoverageFrom の `**` + `/(t|j)s` という書き方も、glob 14 単体では 0 件になる
 *     （`{ts,js}` の書き方なら 571 件）。ただし **jest の照合は picomatch 2.3.2** で、
 *     そちらでは `.ts` / `.js` に一致する（実測: `a.ts`=true）。つまり 0/0 の原因ではない。
 *     どちらの glob でも結果が同じことは実測で確認済み（407 件・同一の数値）。
 *     それでも中括弧の書き方を採るのは、glob 実装が変わっても意図が変わらない書き方だから
 *     （拡張子の文字列一致に見える `.(t|j)s` は、読み手にも「一致しないのでは」と読ませる）。
 *
 * ここでは「行を計上できる provider であること」「収集の対象が .ts を含むこと」
 * 「床が実測に追随した値であること」を、依存を入れずに設定の形から固定する
 * （install 前に走る検査なので node_modules を読まない）。
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

const root = process.env.RETE_ROOT
  ? path.resolve(process.env.RETE_ROOT)
  : path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const packagePath = path.join(root, 'packages/backend/package.json');

function readJestConfig() {
  const pkg = JSON.parse(readFileSync(packagePath, 'utf8'));
  assert.ok(pkg.jest, 'packages/backend/package.json に jest 設定が無い');
  return pkg.jest;
}

/** 収集対象の glob が、`.ts` / `.js` を含む書き方か。 */
export function includesTypeScriptFiles(pattern) {
  // 中括弧の拡張子リスト（`{ts,js}`）は、どの実装でも `.ts` / `.js` に一致する。
  if (/\*\.\{[^}]*\bts\b[^}]*\}/.test(pattern)) return true;
  // 単一拡張子の素直な書き方（`*.ts` など）も受ける。
  if (/\*\.(?:ts|js)$/.test(pattern)) return true;
  // `.(t|j)s` は picomatch（jest の照合）では一致するが、glob 実装によっては一致しない。
  // 収集対象としては受け入れる（0/0 の原因ではない）。
  return /\.\(t\|j\)s$/.test(pattern);
}

test('backend の coverage は、TS の行を計上できる provider を使う（d1352 の真因）', () => {
  const config = readJestConfig();
  assert.equal(
    config.coverageProvider,
    'v8',
    'coverageProvider が v8 でない（既定の babel は ts-jest の TS を計上できず All files 0/0 のまま床が効かない）',
  );
});

test('backend の coverage は、実際に .ts を含む glob で収集している（d1352）', () => {
  const config = readJestConfig();
  const patterns = config.collectCoverageFrom ?? [];
  const include = patterns.filter((pattern) => !pattern.startsWith('!'));
  assert.ok(include.length > 0, 'collectCoverageFrom の対象が空（coverage が 0/0 になる）');
  for (const pattern of include) {
    assert.ok(
      includesTypeScriptFiles(pattern),
      `collectCoverageFrom の "${pattern}" は .ts を含まない（収集対象が空になる）`,
    );
  }
});

test('型宣言（.d.ts）は分母から外す（frontend の vitest と同じ扱い・d1352）', () => {
  const config = readJestConfig();
  const patterns = config.collectCoverageFrom ?? [];
  assert.ok(
    patterns.includes('!**/*.d.ts'),
    '型宣言を除外していない（実行されない型だけのファイルが 0% として分母に入る）',
  );
});

test('backend の coverage の床は、実測（2026-11-19: statements 94.83 / branches 92.98 / functions 87.88 / lines 94.83）に追随している', () => {
  const config = readJestConfig();
  const global = config.coverageThreshold?.global;
  assert.ok(global, 'coverageThreshold.global が無い（床が判定されない）');
  // 実測から 2〜3pt 下を床にする（劣化検知の床であって目標値ではない）。
  assert.ok(global.statements >= 90, `statements の床が低すぎる: ${global.statements}`);
  assert.ok(global.branches >= 88, `branches の床が低すぎる: ${global.branches}`);
  assert.ok(global.functions >= 83, `functions の床が低すぎる: ${global.functions}`);
  assert.ok(global.lines >= 90, `lines の床が低すぎる: ${global.lines}`);
  // 実測を超える床は、正しい設定でも常に赤になる（床を目標値と取り違えない）。
  const measured = { statements: 94.83, branches: 92.98, functions: 87.88, lines: 94.83 };
  for (const [key, value] of Object.entries(measured)) {
    assert.ok(
      global[key] <= value,
      `${key} の床 (${global[key]}) が実測 (${value}) を超えている（正しい設定でも落ちる）`,
    );
  }
});

test('glob の判定は、実際に使われている書き方を取り違えない', () => {
  // 変更前の書き方。picomatch（jest の照合）では一致するため、収集対象としては受ける。
  assert.equal(includesTypeScriptFiles('**/*.(t|j)s'), true);
  // 変更後の書き方。
  assert.equal(includesTypeScriptFiles('**/*.{ts,js}'), true);
  // 単一拡張子の素直な書き方も受ける。
  assert.equal(includesTypeScriptFiles('**/*.ts'), true);
  // 拡張子の指定が無いものは受けない（何でも一致してしまう）。
  assert.equal(includesTypeScriptFiles('**/*'), false);
});
