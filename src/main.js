import './styles/main.css';
import { startApp } from './app.js';

if ('serviceWorker' in navigator && import.meta.env.PROD) {
  window.addEventListener('load', () => {
    navigator.serviceWorker
      .register(new URL('./sw.js', document.baseURI), { scope: './' })
      .catch((error) => console.warn('Service worker registration failed:', error));
  });
}

startApp();
