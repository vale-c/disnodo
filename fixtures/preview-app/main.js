import { message } from './message.js';

const render = (text) => {
  document.getElementById('message').textContent = text;
};

render(message);
// Survives hot updates, reset by a full reload; tests use it to tell them apart.
window.__fixtureLoadedAt ??= Date.now();

if (import.meta.hot) {
  import.meta.hot.accept('./message.js', (module) => {
    if (module) render(module.message);
  });
}
