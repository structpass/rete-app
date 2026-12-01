/**
 * d1350: 本番 compose が backend へ渡す env のうち、**渡し忘れると静かに縮退する**ものを固定する。
 *
 * 実測: `docker-compose.prod.yml` は `REFERENCE_INTEGRATION_API_URL` と
 * `OIDC_*_POST_LOGOUT_REDIRECT_URIS` を backend へ転送しておらず、次の 2 つが本番で効いていなかった。
 *   - reference の入場券失効通知（d1282）… 宛先が既定 `http://localhost:3001/api/v1` になり、
 *     本番コンテナでは自分自身の 3001 を叩いて 404 を握り潰す（notifier は止めない側に倒す）。
 *   - 戻り先の本番検査（d1269）… env が渡らないので main.ts の起動検査が誤設定を見ないまま通る。
 * どちらも「設定したのに効いていない」型で、起動ログを見ても気づけない。
 *
 * ここでは compose の backend サービスブロックを読み、対象の env が environment に載っていること
 * と、宛先の既定がループバック（＝渡し忘れると自分自身へ行く）であることを突き合わせる。
 * 宛先が変わって既定がループバックでなくなったら、この検査は前提が崩れたと分かるよう落とす。
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

const root = process.env.RETE_ROOT
  ? path.resolve(process.env.RETE_ROOT)
  : path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const composePath = path.join(root, 'docker-compose.prod.yml');

/** compose を読み、サービスの `environment:` に載っているキーを集める（YAML 依存を足さない）。 */
export function serviceEnvironmentKeys(text, service) {
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  const start = lines.findIndex((line) => line === `  ${service}:`);
  if (start < 0) throw new Error(`サービス ${service} が compose に見つかりません`);
  const end = lines.findIndex((line, index) => index > start && /^ {2}[A-Za-z0-9_-]+:$/.test(line));
  const block = lines.slice(start, end < 0 ? lines.length : end).join('\n');
  const envStart = block.search(/^\s{4}environment:\s*$/m);
  if (envStart < 0) return [];
  const envText = block.slice(envStart).split('\n').slice(1);
  const keys = [];
  for (const line of envText) {
    // environment の終わり（4 スペース未満の深さの次の要素）で止まる。
    if (/^ {0,4}[A-Za-z0-9_.#-]/.test(line) && !/^ {6}/.test(line)) break;
    // `KEY: value` と `- KEY=value` の両方の書き方を受ける（compose はどちらも許す）。
    const map = /^ {6}([A-Z][A-Z0-9_]*):/.exec(line);
    if (map) keys.push(map[1]);
    const list = /^ {6}- ([A-Z][A-Z0-9_]*)=/.exec(line);
    if (list) keys.push(list[1]);
  }
  return keys;
}

const REQUIRED_BACKEND_ENV = [
  // reference との機械連携（宛先と credential）。
  'REFERENCE_INTEGRATION_API_URL',
  'INTEGRATION_SERVICE_TOKEN',
  // RP 起点ログアウトの戻り先（起動検査の入力）。
  'OIDC_REFERENCE_POST_LOGOUT_REDIRECT_URIS',
  'OIDC_GMIS_POST_LOGOUT_REDIRECT_URIS',
];

test('本番 compose の backend は、reference 連携と戻り先の env を転送している（d1350）', () => {
  const keys = serviceEnvironmentKeys(readFileSync(composePath, 'utf8'), 'backend');
  assert.ok(keys.length > 0, 'backend の environment を読めていない（検査が空回りしている）');
  for (const key of REQUIRED_BACKEND_ENV) {
    assert.ok(
      keys.includes(key),
      `docker-compose.prod.yml の backend が ${key} を転送していない` +
        '（渡し忘れると既定値のまま静かに縮退する・d1350）',
    );
  }
});

test('転送している env は、空でも起動を止めない書き方（未設定の本番を壊さない）', () => {
  const text = readFileSync(composePath, 'utf8').replace(/\r\n/g, '\n');
  for (const key of REQUIRED_BACKEND_ENV) {
    const line = text.split('\n').find((row) => new RegExp(`^\\s+${key}:`).test(row));
    assert.ok(line, `${key} の行が見つからない`);
    // `:?` は未設定で補間エラー。既存本番（値を持たない .env.production）を up できなくするので使わない。
    assert.ok(
      !/: \$\{[A-Z0-9_]+:\?/.test(line),
      `${key} を必須（:?）にすると、値を持たない既存本番の up が止まる: ${line.trim()}`,
    );
  }
});

test('宛先の既定はループバック（渡し忘れ＝自分自身を叩く）で、その前提が崩れていない', () => {
  const compose = readFileSync(composePath, 'utf8');
  // compose は宛先の既定を共有 network の別名で持つ（未設定でも reference へ届く）。
  assert.match(
    compose,
    /REFERENCE_INTEGRATION_API_URL: \$\{REFERENCE_INTEGRATION_API_URL:-http:\/\/reference-backend:3001\/api\/v1\}/,
    'compose の宛先の既定が reference-backend になっていない（既定が localhost のままだと本番で自分自身を叩く）',
  );
  // コード側の既定は変えていない（dev はローカル単体で動く）。本番は起動検査がこの既定を弾く。
  const code = readFileSync(
    path.join(root, 'packages/backend/src/modules/auth/oidc/reference-logout-notifier.ts'),
    'utf8',
  );
  assert.match(
    code,
    /const DEFAULT_API_BASE = 'http:\/\/localhost:3001\/api\/v1';/,
    '通知の既定が変わった。本番の起動検査（validateReferenceIntegrationInProduction）と合わせて見直すこと',
  );
});

test('environment の読み取りは、別サービスや別ブロックのキーを混ぜない', () => {
  const sample = [
    'services:',
    '  backend:',
    '    environment:',
    '      NODE_ENV: production',
    '      # コメント',
    '      ONE: ${ONE:-}',
    '    ports:',
    '      - 127.0.0.1:3001:3001',
    '  frontend:',
    '    environment:',
    '      TWO: ${TWO:-}',
  ].join('\n');
  assert.deepEqual(serviceEnvironmentKeys(sample, 'backend'), ['NODE_ENV', 'ONE']);
  assert.deepEqual(serviceEnvironmentKeys(sample, 'frontend'), ['TWO']);
});
