import '@tvos/ui/tokens.css';
import './phone.css';
import { mount } from 'svelte';
import App from './App.svelte';

if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
  navigator.serviceWorker.register('/sw.js').catch(() => undefined);
}

mount(App, { target: document.getElementById('app')! });
