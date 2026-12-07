// The iris theme. `astryx experimental theme editor` wrote this file once and never changes it again.
// The checked settings live in iris.settings.json and the generated iris.settings.ts;
// change them with `astryx experimental theme editor set iris ...`. Add your own changes below: they win over the settings.
import {defineTheme} from '@astryxdesign/core/theme';
import {irisSettings} from './iris.settings';

export const irisTheme = defineTheme({
  extends: irisSettings,
  name: 'iris',
  adaptations: {
    rules: [
      // 설정에서 온 규칙(누르는 기기의 좁은 화면에서 제목 굵기)을 그대로 둔다.
      ...(irisSettings.adaptations?.rules ?? []),
      // 휴대전화 폭(AppShell이 맨 위 가로 메뉴로 바꾸는 폭과 같은 md 아래)에서만 누르는 자리를 44px 이상으로.
      // 단추 · 아이콘 단추 · 입력 칸 · 고르기 칸이 이 크기를 읽는다. 넓은 폭의 크기(25 · 28 · 32px)는 그대로다.
      // 편집기(theme editor)는 화면 폭 조건을 다루지 않아서 여기에 직접 적는다.
      {when: {width: {below: 'md'}}, value: {tokens: {'--size-element-sm': '44px', '--size-element-md': '44px', '--size-element-lg': '44px'}}},
    ],
  },
});
