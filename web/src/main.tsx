import '@astryxdesign/core/reset.css';
import '@astryxdesign/core/astryx.css';
// Iris가 함께 담는 글꼴(IBM Plex Sans KR · JetBrains Mono)을 선언만 한다. 화면 글꼴로 정하는 것은 테마의 몫.
import './fonts/fonts.css';
import {StrictMode} from 'react';
import {createRoot} from 'react-dom/client';
import {Theme} from '@astryxdesign/core/theme';
import {ToastViewport} from '@astryxdesign/core/Toast';
import {themes, defaultThemeSlug} from '../astryx-themes.js';
import {App} from './App';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Theme theme={themes[defaultThemeSlug as keyof typeof themes]}>
      {/* 웹 화면의 알림(components/WebNotify.tsx)이 띄우는 한 줄의 자리. 한 번에 셋까지만 쌓는다. */}
      <ToastViewport position="bottomEnd" maxVisible={3}>
        <App />
      </ToastViewport>
    </Theme>
  </StrictMode>,
);
