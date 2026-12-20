import axiomsPackData from '../../packs/axioms.json';
import type { AxiomEntry, AxiomsPack } from '../core/types';

export function loadAxiomsPack(): AxiomsPack {
  return axiomsPackData as AxiomsPack;
}

export function loadAllAxioms(): AxiomEntry[] {
  const pack = loadAxiomsPack();
  return [...pack.axioms].sort((a, b) => a.order - b.order);
}
