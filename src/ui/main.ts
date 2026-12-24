import { mount } from 'svelte';
import App from './App.svelte';
import './app.css';
import { onlyWhatWasMeant } from './double-press.ts';

onlyWhatWasMeant(window);
mount(App, { target: document.body });
