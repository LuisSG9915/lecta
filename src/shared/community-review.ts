/** Una guía compartida, como la ve el dueño al revisarla. */
export interface CommunityReviewItem {
  hash: string;
  title: string;
  author: string;
  sharers: number;
  /** Primeros capítulos, para reconocer la obra. */
  chapters: string[];
  /** Versión por revisar; null si no hay nada pendiente. */
  pendingEtag: string | null;
  approved: boolean;
  /** Por qué se consideró de dominio público. */
  basis: string;
}
