import '@tvos/ui/tokens.css';
import './tv.css';
import { mount } from 'svelte';
import { installTvScale } from '@tvos/ui';
import App from './App.svelte';

installTvScale(1080);
mount(App, { target: document.getElementById('app')! });
