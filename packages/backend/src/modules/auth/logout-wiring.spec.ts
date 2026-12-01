import { Logger } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { OIDC_PROVIDER } from 'nest-oidc-provider';
import type { Request } from 'express';
import { OidcSessionLogoutService } from './oidc/oidc-session-logout.service';
import { OIDC_SESSION_COOKIE, signCookieValue } from './oidc/oidc-session-cookie';
import { AuthModule } from './auth.module';
import { ReferenceLogoutNotifier } from './oidc/reference-logout-notifier';
import { OidcAppSessionLogoutService } from './oidc/oidc-app-session-logout.service';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * d1354: ログアウトの配線を固定する。
 *
 * ここまでの spec は「部品の中身」しか見ておらず、**部品が実際に組み上がっているか**は
 * 誰も確かめていなかった。実測: `main.ts` から `sameOrigins` を渡す 3 行を消しても、
 * CORS の配線ごと止めても、既存の spec はすべて緑のままだった。
 */
const KEY = 'dev-rete-cookie-key-0123456789abcdef0123';

describe('ログアウトの配線（d1354）', () => {
  let warnSpy: jest.SpyInstance;

  beforeEach(() => {
    warnSpy = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
  });

  afterEach(() => {
    warnSpy.mockRestore();
  });

  // 署名鍵は provider が持っている（env を読み直さない）。DI で provider が入らないと
  // 「鍵が空」になり、SSO セッションが消えないまま静かに縮退する。
  it('OidcSessionLogoutService は provider を受け取り、その鍵で署名を検証する（DI の配線）', async () => {
    const session = { destroy: jest.fn(async () => undefined), authorizations: {} };
    const provider = {
      keys: [KEY],
      Session: { find: jest.fn(async () => session) },
      AccessToken: { revokeByGrantId: jest.fn(async () => undefined) },
    };
    const module = await Test.createTestingModule({
      providers: [OidcSessionLogoutService, { provide: OIDC_PROVIDER, useValue: provider }],
    }).compile();

    const service = module.get(OidcSessionLogoutService);
    const value = `${OIDC_SESSION_COOKIE}=session-1`;
    const req = {
      headers: { cookie: `${value}; ${OIDC_SESSION_COOKIE}.sig=${signCookieValue(KEY, value)}` },
    } as unknown as Request;

    await expect(service.endSession(req)).resolves.toBe('session-1');
    expect(provider.Session.find).toHaveBeenCalledWith('session-1');
    expect(session.destroy).toHaveBeenCalledTimes(1);
    // provider の鍵を使った（env から読み直していない）。
    expect(warnSpy).not.toHaveBeenCalled();
  });

  // 部品が AuthModule に登録されていなければ、コントローラーへ注入できない（起動時に落ちる）。
  // AuthModule 全体の compile は DB へ触る Module を巻き込むため、登録の有無をソースで pin する。
  //
  // d1354: 「行を消す」だけでなく「コメントアウトで無効化する」も捕まえる。生の文字列を見ると
  // `// OidcSessionLogoutService,` でも一致して緑になる（実測）。コメントを落としてから見る。
  it('AuthModule がログアウトの部品を providers に登録している', () => {
    const providers = providersBlock(readFileSync(join(__dirname, 'auth.module.ts'), 'utf8'));
    for (const name of [
      'OidcSessionLogoutService',
      'OidcAppSessionLogoutService',
      'ReferenceLogoutNotifier',
    ]) {
      expect(providers).toContain(name);
    }
  });

  // 参照（import）だけして providers へ入れ忘れる形を作らない。
  it('AuthModule の providers は、参照しているログアウト系 provider をすべて含む', () => {
    const source = stripComments(readFileSync(join(__dirname, 'auth.module.ts'), 'utf8'));
    const imported = [...source.matchAll(/^import \{ (\w+) \} from '\.\/oidc\//gm)].map(
      (match) => match[1],
    );
    expect(imported.length).toBeGreaterThan(0);
    const providers = providersBlock(source);
    for (const name of imported) {
      // 定数・型は対象外（provider クラスだけ見る）。
      if (!name.endsWith('Service') && !name.endsWith('Notifier')) continue;
      expect(providers).toContain(name);
    }
  });

  // コメントアウトした provider を「登録済み」と読み違えないこと（この検査自身の効き目）。
  it('providers の読み取りは、コメントアウトで無効化された provider を登録済みと見なさない', () => {
    const source = [
      'providers: [',
      '  AuthService,',
      '  // OidcSessionLogoutService,',
      '],',
      'exports: [AuthService],',
    ].join('\n');
    expect(providersBlock(source)).not.toContain('OidcSessionLogoutService');
  });

  // providers と exports の間に別のキーが挟まっても読めること（並びに依存しない）。
  it('providers の読み取りは、キーの並びに依存しない', () => {
    const source = ['providers: [', '  AuthService,', '],', 'controllers: [],', 'exports: []'].join(
      '\n',
    );
    expect(providersBlock(source)).toContain('AuthService');
  });

  it('AuthModule の参照するログアウト部品は、実体として存在する', () => {
    expect(typeof ReferenceLogoutNotifier).toBe('function');
    expect(typeof OidcAppSessionLogoutService).toBe('function');
    expect(typeof OidcSessionLogoutService).toBe('function');
    expect(typeof AuthModule).toBe('function');
  });
});

/** 行コメントとブロックコメントを落とす（無効化された行を「在る」と読み違えないため）。 */
function stripComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/[^\n]*/g, '$1');
}

/** `providers: [...]` の中身を取り出す（角括弧の対応を数える・キーの並びに依存しない）。 */
function providersBlock(source: string): string {
  const stripped = stripComments(source);
  const start = stripped.search(/\bproviders:\s*\[/);
  if (start < 0) return '';
  const open = stripped.indexOf('[', start);
  let depth = 0;
  for (let index = open; index < stripped.length; index += 1) {
    if (stripped[index] === '[') depth += 1;
    else if (stripped[index] === ']') {
      depth -= 1;
      if (depth === 0) return stripped.slice(open + 1, index);
    }
  }
  return '';
}
