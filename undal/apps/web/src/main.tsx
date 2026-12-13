import { hydrateRoot, createRoot } from 'react-dom/client';
import { HydratedApp } from './hydrated';
import './styles.css';

const root = document.getElementById('root');
if (!root) throw new Error('Missing root');
const app = <HydratedApp initialPath={root.dataset.prerenderPath ?? window.location.pathname} currentPath={window.location.pathname} />;
if (root.hasChildNodes()) hydrateRoot(root, app);
else createRoot(root).render(app);
