import {createRoot} from 'react-dom/client';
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

createRoot(document.getElementById('root')!).render(<App />);
