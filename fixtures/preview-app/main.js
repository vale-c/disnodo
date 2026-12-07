import { message } from './message.js';

const render = (text) => {
  document.getElementById('message').textContent = text;
};

render(message);

if (import.meta.hot) {
  import.meta.hot.accept('./message.js', (module) => {
    if (module) render(module.message);
  });
}
