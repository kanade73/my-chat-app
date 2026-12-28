import {useEffect, useLayoutEffect} from 'react';
import {createRoot} from 'react-dom/client';
import '@astryxdesign/core/reset.css';
import '@astryxdesign/core/astryx.css';
import {Theme} from '@astryxdesign/core/theme';
import {SKINS, skinOf} from './themes';
import './app.css';
import {App} from './App';
import {DEFAULT_READING, applyReading} from './reading';
import {useStore} from './store';

// 日本語変換を確定する Enter で送信しない。WebKit では確定時の keydown が isComposing = false で届くため、keyCode 229 も見る
window.addEventListener(
  'keydown',
  e => {
    if (e.key === 'Enter' && (e.isComposing || e.keyCode === 229)) e.stopImmediatePropagation();
  },
  true,
);

function Root() {
  const mode = useStore(s => s.mode);
  const skin = useStore(s => skinOf(s.skin));
  // デスクトップアプリでは Dock のアイコンも合わせる
  useEffect(() => window.setAppIcon?.(skin), [skin]);
  const reading = useStore(s => s.reading);
  useLayoutEffect(() => applyReading({...DEFAULT_READING, ...reading}), [reading]);
  return (
    <Theme theme={SKINS[skin].main} mode={mode}>
      <App />
    </Theme>
  );
}

createRoot(document.getElementById('root')!).render(<Root />);
