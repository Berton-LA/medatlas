import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './index.css';
import {PracticeAudit} from './components/PracticeAudit'
import App from './App.tsx';
import './design.css';

// Register Offline-First Service Worker on HTTPS or localhost (skipped on file:// standalone mode)
if (
  typeof window !== 'undefined' &&
  'serviceWorker' in navigator &&
  (window.location.protocol === 'https:' || window.location.hostname === 'localhost')
) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch(() => {
      // Service worker optional in restricted preview sandboxes
    });
  });
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    {new URLSearchParams(window.location.search).get('maskAudit')==='1'?<PracticeAudit/>:<App />}
  </StrictMode>
);
