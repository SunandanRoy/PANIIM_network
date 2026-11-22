import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { controller } from './controller';
import { installKeyboard } from './keyboard';
import { store } from './store';
import './styles.css';

// Main-thread health check for the debug panel: count long tasks (> 50 ms).
try {
  new PerformanceObserver((list) => {
    for (const e of list.getEntries()) {
      store.set((s) => ({
        longTasks: { count: s.longTasks.count + 1, maxMs: Math.max(s.longTasks.maxMs, e.duration) },
      }));
    }
  }).observe({ type: 'longtask', buffered: true });
} catch {
  /* longtask not supported */
}

// The Mixer's AudioContext may only start after a user gesture.
const resume = () => void controller.audio.resume();
window.addEventListener('pointerdown', resume, { once: true, capture: true });
window.addEventListener('keydown', resume, { once: true, capture: true });

installKeyboard();
void controller.init();

const root = document.getElementById('root');
if (root) {
  createRoot(root).render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
}
