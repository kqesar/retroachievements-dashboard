import { mount } from 'svelte';
import App from './App.svelte';
import { setupI18n } from './lib/i18n/index.svelte.ts';
import { startRouter } from './lib/router/router.svelte.ts';
import { restoreSession } from './lib/stores/session.svelte.ts';
import './styles/tokens.css';

setupI18n();
startRouter();

const target = document.getElementById('app');
if (!target) throw new Error('Missing #app mount point in index.html');

const app = mount(App, { target });

// Kicked off after mount so the shell paints immediately; the router holds
// route rendering until the session resolves.
void restoreSession();

export default app;
