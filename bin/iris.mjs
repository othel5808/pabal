#!/usr/bin/env node
// Iris CLI 진입점. TypeScript 소스를 Node 22의 타입 제거 기능으로 직접 실행한다.
process.removeAllListeners('warning');
process.on('warning', (w) => { if (w.name !== 'ExperimentalWarning') console.error(w.stack ?? String(w)); });
const { main } = await import('../src/cli/main.ts');
await main(process.argv.slice(2));
