// Posesión de los refs de anclaje (pageAnchorRef, pendingPageRef).
// Primer paso de R1: centralizar la propiedad de los refs sin mover aún
// la lógica de restore (que vive en useReaderSectionLoader, useReaderReflow,
// useReaderSyntacticLines, useReaderPageMetrics). Extraído de Reader.tsx.
import { useRef } from "react";

type PendingPage = {
  snippet?: string;
  match?: string;
  fragment?: string;
  anchor?: string;
  // Fracción del bloque ancla ya leída (0–1), como en scroll.
  anchorOffset?: number;
  at?: "end";
  ratio?: number;
  flash?: boolean;
} | null;

// Fracción del bloque del ancla rastreada en páginas. Va aparte de
// `pageAnchorRef` (texto) y se empareja por texto: solo vale si `text`
// coincide con el ancla vigente.
export type PageAnchorOffset = { text: string; offset: number } | null;

export interface ReaderAnchoringRefs {
  pageAnchorRef: { current: string | null };
  pageAnchorOffsetRef: { current: PageAnchorOffset };
  pendingPageRef: { current: PendingPage };
}

export function useReaderAnchoring(): ReaderAnchoringRefs {
  const pageAnchorRef = useRef<string | null>(null);
  const pageAnchorOffsetRef = useRef<PageAnchorOffset>(null);
  const pendingPageRef = useRef<PendingPage>(null);
  return { pageAnchorRef, pageAnchorOffsetRef, pendingPageRef };
}
