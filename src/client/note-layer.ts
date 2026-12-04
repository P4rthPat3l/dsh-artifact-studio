import type { DesignNote } from '../design-notes.ts';
import type { CanvasViewport } from './canvas/entry.ts';

/** A screen-space box inside the canvas pane. */
interface NoteBox {
  left: number;
  top: number;
  width: number;
  height: number;
}

/** A measured size. */
export interface NoteSize {
  width: number;
  height: number;
}

/** The smallest screen box a note pin keeps, so a fitted board still has a target. */
const MIN_PIN = 12;
/** Padding around the pinned layer, in page units, so the ring clears the marker. */
const PIN_PAD = 6;
/** The gap between a pin and its card, and the inset from the pane edges. */
const CARD_GAP = 12;
const CARD_OFFSET = 8;

/**
 * The pin's screen box for one note: the layer's page box under the viewport,
 * padded, and never smaller than a touch target.
 * @param note the note and its layer box.
 * @param viewport the canvas viewport.
 * @returns the pin box.
 */
export function notePinBox(note: DesignNote, viewport: CanvasViewport): NoteBox {
  const rawWidth = note.width * viewport.zoom;
  const rawHeight = note.height * viewport.zoom;
  const width = Math.max(MIN_PIN, rawWidth + PIN_PAD * 2 * viewport.zoom);
  const height = Math.max(MIN_PIN, rawHeight + PIN_PAD * 2 * viewport.zoom);
  return {
    left: note.x * viewport.zoom + viewport.panX + rawWidth / 2 - width / 2,
    top: note.y * viewport.zoom + viewport.panY + rawHeight / 2 - height / 2,
    width,
    height,
  };
}

/**
 * The card's screen position beside a pin, flipped and clamped to the pane.
 * @param pin the pin box.
 * @param card the measured card size.
 * @param pane the visible pane size.
 * @returns the card's top-left position.
 */
export function noteCardBox(pin: NoteBox, card: NoteSize, pane: NoteSize): { left: number; top: number } {
  let left = pin.left + pin.width + CARD_GAP;
  if (left + card.width > pane.width - CARD_GAP) left = pin.left - card.width - CARD_GAP;
  left = Math.max(CARD_GAP, Math.min(left, pane.width - card.width - CARD_GAP));
  let top = pin.top - CARD_OFFSET;
  top = Math.max(CARD_GAP, Math.min(top, pane.height - card.height - CARD_GAP));
  return { left, top };
}
