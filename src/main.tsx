import { createRoot } from 'react-dom/client';
import Home from './pages/Home';
import './styles/theme.css';

const root = document.getElementById('root');
if (!root) throw new Error('index.html is missing the #root element');

createRoot(root).render(<Home />);
