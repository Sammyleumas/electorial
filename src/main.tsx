import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import './index.css';
import { registerDeptVoteServiceWorker } from './lib/push.ts';

void registerDeptVoteServiceWorker();

createRoot(document.getElementById('root')!).render(<App />);
