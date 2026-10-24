import '@tvos/ui/tokens.css';
import './tv.css';
import { mount } from 'svelte';
import { installTvScale } from '@tvos/ui';
import App from './App.svelte';
import WidgetsApp from './WidgetsApp.svelte';

installTvScale(1080);
if (new URLSearchParams(location.search).has('widgets')) {
  // The widget window over Wallpaper Engine: see-through everywhere but the widgets.
  for (const el of [document.documentElement, document.body]) el.style.background = 'transparent';
  mount(WidgetsApp, { target: document.getElementById('app')! });
} else {
  mount(App, { target: document.getElementById('app')! });
}
