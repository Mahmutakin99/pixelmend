import {createRoot} from 'react-dom/client';
import {App} from './app/App';
import './bridge';
import './styles/tokens.css';
import './styles/app.css';

createRoot(document.getElementById('root')!).render(<App />);
