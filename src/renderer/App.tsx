import { useEffect, useState } from 'react';

export const App = () => {
  const [version, setVersion] = useState<string | null>(null);

  useEffect(() => {
    void window.framequilt.getVersion().then((result) => {
      if (result.ok) setVersion(result.value);
    });
  }, []);

  return (
    <main>
      <h1>Framequilt</h1>
      {version && <p data-testid="app-version">Version {version}</p>}
    </main>
  );
};
