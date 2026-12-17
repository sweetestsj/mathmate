import { useEffect, useMemo } from 'react';
import { StudyScreen } from './components/StudyScreen';
import { loadAllTheorems } from './data/packs';
import { mathmateStore } from './state/store';

export function App() {
  const theorems = useMemo(() => loadAllTheorems(), []);

  useEffect(() => {
    void mathmateStore.hydrate();
  }, []);

  return <StudyScreen theorems={theorems} store={mathmateStore} />;
}

export default App;
