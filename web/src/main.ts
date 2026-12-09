import './style.css';
import { startLauncher } from './launcher';
import { registerServiceWorker } from './pwa/register';
import './gamified.css';

const root = document.getElementById('app')!;
const isLauncher = new URLSearchParams(location.search).get('launcher') === '1';
const gamified = new URLSearchParams(location.search).get('gamified') === '1';
document.documentElement.classList.toggle('gamified', gamified);
if (gamified) document.title = 'Prism Constellation';

if (!isLauncher && !gamified) registerServiceWorker();
startLauncher(root);
