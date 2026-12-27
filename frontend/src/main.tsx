import { createRoot } from 'react-dom/client';
import App from './App.tsx';
// Bundled fonts/icons (offline-safe for Electron file://). No CDN at runtime.
import '@fontsource/lato/400.css';
import '@fontsource/lato/700.css';
import '@fontsource/red-hat-text/400.css';
import '@fontsource/red-hat-text/500.css';
import '@fontsource/red-hat-text/600.css';
import '@fontsource/red-hat-text/700.css';
import '@fontsource/spline-sans-mono/400.css';
import '@fontsource/spline-sans-mono/500.css';
import 'material-symbols/outlined.css';
import './index.css';

// Global error forwarding so renderer crashes show in the Electron terminal
// instead of silently blanking the window.
window.onerror = (msg, url, line, col, error) => {
  console.error('[NIU RUNTIME ERROR]', { msg, url, line, col, stack: error?.stack });
  return false;
};
window.addEventListener('unhandledrejection', (ev) => {
  console.error('[NIU UNHANDLED REJECTION]', ev.reason);
});

const rootEl = document.getElementById('root');
if (!rootEl) {
  console.error('[NIU FATAL] #root element not found in index.html');
} else {
  console.log('[NIU BOOT] mounting React app');
  createRoot(rootEl).render(<App />);
  // Check if React committed anything to the DOM
  setTimeout(() => {
    const children = rootEl.children.length;
    const html = rootEl.innerHTML.substring(0, 200);
    console.log('[NIU DOM CHECK] rootEl children:', children, 'innerHTML:', html);
    if (children === 0) {
      console.error('[NIU DOM CHECK] React did not commit any DOM nodes to #root!');
      rootEl.innerHTML = '<div style="position:fixed;top:0;left:0;right:0;bottom:0;background:#ff0000;color:#fff;z-index:999999;display:flex;flex-direction:column;align-items:center;justify-content:center;font-family:sans-serif;"><div style="font-size:48px;font-weight:bold;">REACT DOM COMMIT FAILED</div><div style="font-size:18px;">React mounted but did not commit DOM nodes to #root</div></div>';
    }
  }, 1000);
}
