import { useEffect, useMemo } from 'react';
import { StudyScreen } from './components/StudyScreen';
import { loadAllAxioms } from './data/axioms';
import { loadAllTheorems } from './data/packs';
import { mathmateStore } from './state/store';

export function App() {
  const theorems = useMemo(() => loadAllTheorems(), []);
  const axioms = useMemo(() => loadAllAxioms(), []);

  useEffect(() => {
    void mathmateStore.hydrate();
  }, []);

  return <StudyScreen theorems={theorems} axioms={axioms} store={mathmateStore} />;
}

export default App;
