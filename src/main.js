import './styles/main.css';
import { startApp } from './app.js';
import { createSwUpdateController } from './app/swUpdate.js';

function renderUpdateBanner(snapshot) {
  const banner = document.getElementById('update-banner');
  if (!banner) return;
  if (!snapshot.waiting) {
    banner.hidden = true;
    banner.innerHTML = '';
    return;
  }
  banner.hidden = false;
  banner.innerHTML = `<span class="update-banner-text">نسخهٔ جدید آماده است — به‌روزرسانی</span>
    <button type="button" class="btn btn-primary update-banner-btn" id="apply-sw-update">به‌روزرسانی</button>`;
  const button = document.getElementById('apply-sw-update');
  if (button) {
    button.onclick = () => {
      if (controllerRef) controllerRef.applyUpdate();
    };
  }
}

let controllerRef = null;

if ('serviceWorker' in navigator && import.meta.env.PROD) {
  controllerRef = createSwUpdateController({
    register: () => navigator.serviceWorker.register(new URL('./sw.js', document.baseURI), { scope: './' }),
  });
  controllerRef.subscribe(renderUpdateBanner);
  renderUpdateBanner(controllerRef.getState());
  window.addEventListener('load', () => {
    void controllerRef.start();
  });
}

void startApp();
