import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import './index.css';

(window as unknown as { __SM_MOUNTED__?: boolean }).__SM_MOUNTED__ = true;
createRoot(document.getElementById('root')!).render(<App />);
