// 시험용 "다른 Iris 프로세스": worker_threads로 띄운다. 모듈 상태(메모리의 접근 토큰 · 진행 중인 로그인 · 갱신 세대 캐시)가
// 따로 있고, 같은 DB 파일과 같은 파일 보관소를 다른 연결로 연다 — 서버와 CLI가 같은 ~/.iris를 보는 것과 같다.
// 다른 스레드라 DB 잠금을 기다리며 멈춰도 시험(주 스레드)이 함께 멈추지 않는다.
import { parentPort, workerData } from 'node:worker_threads';
import { openDb } from '../src/core/db.ts';
import { FileSecretStore } from '../src/connect/secrets.ts';
import { logoutConnection, oauthTokens, pasteLogin, setOAuthEndpointsForTest, startLogin } from '../src/connect/oauth.ts';

const { dir, secretsFile, endpoints } = workerData as { dir: string; secretsFile: string; endpoints: { authorize: string; token: string; revoke: string } };
const db = openDb(dir);
const store = new FileSecretStore(secretsFile);
setOAuthEndpointsForTest('google', endpoints);

type Msg = { id: number; op: 'refresh' | 'start' | 'paste' | 'logout'; connId?: string; loginId?: string; text?: string; signal?: Int32Array };

parentPort!.on('message', async (m: Msg) => {
  try {
    let value: unknown;
    if (m.op === 'refresh') {
      const conn = db.get('SELECT * FROM connections WHERE id = ?', m.connId)!;
      // 주 스레드에 "이제 갱신을 시작한다"를 알린다(주 스레드는 로그아웃 한가운데에서 이것을 기다린다).
      if (m.signal) {
        Atomics.store(m.signal, 0, 1);
        Atomics.notify(m.signal, 0);
      }
      value = await oauthTokens(db, store, conn).get();
    } else if (m.op === 'start') {
      const v = await startLogin(db, store, m.connId!, 'test-worker');
      value = { id: v.id, auth_url: v.auth_url };
    } else if (m.op === 'logout') {
      const r = await logoutConnection(db, store, m.connId!, 'test-worker');
      value = { status: r.status };
    } else {
      const v = await pasteLogin(m.loginId!, m.text);
      value = { status: v.status };
    }
    parentPort!.postMessage({ id: m.id, ok: true, value });
  } catch (e) {
    parentPort!.postMessage({ id: m.id, ok: false, error: String((e as Error)?.message ?? e) });
  }
});
