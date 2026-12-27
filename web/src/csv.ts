import type { Diagnosis, Misconception } from './api';
import { VERDICT_LABEL, verdictOf } from './api';

export type ClassRow = { label: string; answer: string; diagnosis?: Diagnosis; error?: string };

function cell(value: string) {
  // Quoting a CSV field alone does not stop spreadsheet apps from evaluating it.
  const safe = /^(?:\s*[=+@-]|[\t\r\n])/u.test(value) ? `'${value}` : value;
  return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

export function toCsv(rows: ClassRow[], source: string, questionId: string, misconceptions: Misconception[]): string {
  const head = ['source', 'question_id', 'row', 'answer', 'verdict', 'answer_correct', 'reasoning', 'misconception_id', 'misconception', 'evidence'];
  const lines = rows.map(({ label, answer, diagnosis: d, error }) => {
    if (!d) return [source, questionId, label, answer, error ? `Failed: ${error}` : 'Not analyzed', '', '', '', '', ''];
    return [
      source,
      questionId,
      label,
      answer,
      VERDICT_LABEL[verdictOf(d)],
      d.answer_correct === null ? '' : String(d.answer_correct),
      d.reasoning,
      d.misconception_id ?? '',
      misconceptions.find((m) => m.id === d.misconception_id)?.name ?? '',
      d.evidence ?? '',
    ];
  });
  return [head, ...lines].map((r) => r.map(cell).join(',')).join('\r\n') + '\r\n';
}

export function download(filename: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}
