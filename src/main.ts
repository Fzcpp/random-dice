// 启动入口：创建 App，失败时给出可读的错误提示。
import { App } from './app';

function boot(): void {
  const canvas = document.getElementById('stage') as HTMLCanvasElement | null;
  const ui = document.getElementById('ui');
  if (!canvas || !ui) return;
  try {
    const app = new App(canvas, ui);
    (window as unknown as { __game: App }).__game = app;
    void app.start();
  } catch (err) {
    console.error(err);
    const box = document.createElement('div');
    box.className = 'fatal';
    box.textContent = '无法启动：浏览器可能不支持 WebGL，或显卡加速被禁用。';
    ui.appendChild(box);
  }
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
else boot();
