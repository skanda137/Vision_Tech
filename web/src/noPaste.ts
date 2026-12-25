import type { ClipboardEvent, DragEvent } from 'react';
import { useState } from 'react';

export const PASTE_OFF = 'Pasting is off. Type your answer in your own words.';

/** Stops a quick paste or drop. Voice typing and keyboard suggestions still get through. */
export function useNoPaste() {
  const [blocked, setBlocked] = useState(false);
  const block = (e: ClipboardEvent | DragEvent) => {
    e.preventDefault();
    setBlocked(true);
  };
  return { blocked, clear: () => setBlocked(false), handlers: { onPaste: block, onDrop: block } };
}
