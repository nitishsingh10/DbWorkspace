import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import './index.css';

if (typeof document !== 'undefined') {
  const disableAutocorrect = (el: EventTarget | null) => {
    if (!(el instanceof HTMLElement)) return;
    if (
      el.tagName === 'INPUT' ||
      el.tagName === 'TEXTAREA' ||
      el.isContentEditable
    ) {
      el.setAttribute('autocorrect', 'off');
      el.setAttribute('autocapitalize', 'off');
      el.setAttribute('spellcheck', 'false');
      if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
        el.spellcheck = false;
        if (!el.getAttribute('autocomplete')) {
          el.setAttribute('autocomplete', el.type === 'password' ? 'new-password' : 'off');
        }
      }
    }
  };
  document.addEventListener('focusin', (e) => disableAutocorrect(e.target), true);
}

ReactDOM.createRoot(document.getElementById('root') as HTMLElement).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
