import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { useAuthStore } from './lib/auth-store';
import { listenForSignOut } from './lib/sign-out-bus';
import './index.css';

const container = document.getElementById('root');

if (!container) {
  throw new Error('Root element not found');
}

/**
 * A sign-out in another tab of this browser ends this one too. The
 * access token it holds would otherwise stay good until it expires.
 */
listenForSignOut(() => {
  useAuthStore.getState().clear();
});

createRoot(container).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
