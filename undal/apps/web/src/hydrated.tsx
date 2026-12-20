import { useEffect, useState } from 'react';
import { App } from './App';

// A static store shell is shared by every ID. Hydrate exactly the server markup
// before switching to the actual browser URL and loading its real menu.
export function HydratedApp({ initialPath, currentPath }: { initialPath: string; currentPath: string }) {
  const [path, setPath] = useState(initialPath);
  useEffect(() => { setPath(currentPath); }, [currentPath]);
  return <App path={path} />;
}
