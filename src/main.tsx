import { createRoot } from 'react-dom/client';
import '@fontsource-variable/manrope';
import '@fontsource/instrument-serif/400.css';
import '@fontsource/instrument-serif/400-italic.css';
import '@fontsource-variable/jetbrains-mono';
import App from './App';
import './styles/index.css';

createRoot(document.getElementById('root') as HTMLElement).render(<App />);
