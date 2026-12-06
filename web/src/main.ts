import './style.css';
import { startLauncher } from './launcher';
import { registerServiceWorker } from './pwa/register';

const root = document.getElementById('app')!;
const isLauncher = new URLSearchParams(location.search).get('launcher') === '1';

if (!isLauncher) registerServiceWorker();
startLauncher(root);
