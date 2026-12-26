import '@lwc/synthetic-shadow';
import { createElement } from 'lwc';
import CleanupApp from 'c/cleanupApp';

const root = document.getElementById('app');
const app = createElement('c-cleanup-app', { is: CleanupApp });
root.appendChild(app);

const toast = document.getElementById('toast');
let timer;
root.addEventListener('previewtoast', ({ detail }) => {
    toast.textContent = `${detail.title}. ${detail.message}`;
    toast.dataset.variant = detail.variant;
    toast.hidden = false;
    clearTimeout(timer);
    timer = setTimeout(() => {
        toast.hidden = true;
    }, 5000);
});
// Links to records work only in Salesforce.
root.addEventListener('click', (event) => {
    if (event.composedPath().some((node) => node.tagName === 'A')) {
        event.preventDefault();
    }
});
