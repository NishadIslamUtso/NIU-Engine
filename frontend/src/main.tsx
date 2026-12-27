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
}
