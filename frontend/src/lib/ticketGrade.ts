export interface TicketGradeItem { id: string; ok: boolean; text: string }
export interface TicketGradeLine { n: number; text: string; fits: boolean; reason: string | null }
export interface TicketGradeView {
  key: string;
  ready: boolean;
  gradedAt: string;
  startAnyway: boolean;
  held: boolean;
  items: TicketGradeItem[];
  relevance: { checked: boolean; lines: TicketGradeLine[] };
}

export const GRADE_HELD_TEXT = 'Held: needs fixes';

export const gradeLabel = (grade: Pick<TicketGradeView, 'ready'>) => (grade.ready ? 'Ready' : 'Needs fixes');

export const gradeCronLine = (grade: Pick<TicketGradeView, 'ready' | 'held' | 'startAnyway'>) => (
  grade.held ? GRADE_HELD_TEXT : !grade.ready && grade.startAnyway ? 'Hold lifted by Start anyway' : 'Not held by the grade'
);

export const gradedAtText = (iso: string) => new Date(iso).toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
