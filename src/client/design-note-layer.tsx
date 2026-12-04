import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import type { DesignNote } from '../design-notes.js';
import type { CanvasViewport } from './canvas/entry.js';
import type { Translator } from './harness.js';
import { noteCardBox, notePinBox } from './note-layer.js';
import type { NoteSize } from './note-layer.js';

/** What the note layer needs from the canvas tab. */
interface DesignNoteLayerProps {
  t: Translator;
  notes: readonly DesignNote[];
  viewport: CanvasViewport;
}

/**
 * The notes on the live canvas: a pin over each noted layer and one shared card.
 * The layer sits above the canvas, so a pin opens the note without reaching the
 * editor's selection or pan input.
 * @param props the translator, notes, and viewport.
 * @returns the pin and card layer.
 */
export function DesignNoteLayer({ t, notes, viewport }: DesignNoteLayerProps) {
  const layerRef = useRef<HTMLDivElement | null>(null);
  const cardRef = useRef<HTMLDivElement | null>(null);
  const closeButtonRef = useRef<HTMLButtonElement | null>(null);
  const openerRef = useRef<HTMLButtonElement | null>(null);
  const latestClose = useRef<(focusPin: boolean) => void>(() => undefined);
  const hideTimer = useRef(0);
  const suppressFocus = useRef(false);
  const pinnedRef = useRef<string | null>(null);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [pinnedId, setPinnedId] = useState<string | null>(null);
  pinnedRef.current = pinnedId;
  const [pane, setPane] = useState<NoteSize>({ width: 0, height: 0 });
  const [cardSize, setCardSize] = useState<NoteSize | null>(null);
  const id = useId().replace(/:/g, '');
  const cardId = 'art-note-card-' + id;
  const titleId = cardId + '-title';
  const textId = cardId + '-text';
  const activeNote = activeId === null ? null : notes.find((note) => note.nodeId === activeId) ?? null;

  useEffect(() => {
    const layer = layerRef.current;
    if (layer === null) return undefined;
    const measure = (): void => setPane({ width: layer.clientWidth, height: layer.clientHeight });
    measure();
    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', measure);
      return () => window.removeEventListener('resize', measure);
    }
    const observer = new ResizeObserver(measure);
    observer.observe(layer);
    return () => observer.disconnect();
  }, []);

  useLayoutEffect(() => {
    if (activeNote === null) {
      setCardSize(null);
      return;
    }
    const card = cardRef.current;
    if (card === null) return;
    setCardSize({ width: card.offsetWidth, height: card.offsetHeight });
  }, [activeNote?.nodeId, activeNote?.title, activeNote?.text, pane.width]);

  function clearHide(): void {
    if (hideTimer.current === 0) return;
    window.clearTimeout(hideTimer.current);
    hideTimer.current = 0;
  }

  function close(focusPin: boolean): void {
    clearHide();
    setPinnedId(null);
    pinnedRef.current = null;
    setActiveId(null);
    setCardSize(null);
    if (focusPin && openerRef.current !== null) {
      suppressFocus.current = true;
      openerRef.current.focus();
      suppressFocus.current = false;
    }
  }

  function show(note: DesignNote, pin: HTMLButtonElement): void {
    clearHide();
    setActiveId(note.nodeId);
    setPinnedId((current) => (current === null ? null : note.nodeId));
    if (pinnedRef.current !== null) pinnedRef.current = note.nodeId;
    openerRef.current = pin;
  }

  function toggle(note: DesignNote, pin: HTMLButtonElement): void {
    if (pinnedId === note.nodeId) {
      close(false);
      return;
    }
    setPinnedId(note.nodeId);
    pinnedRef.current = note.nodeId;
    show(note, pin);
    closeButtonRef.current?.focus();
  }

  function scheduleHide(): void {
    if (pinnedRef.current !== null) return;
    clearHide();
    hideTimer.current = window.setTimeout(() => {
      hideTimer.current = 0;
      if (pinnedRef.current !== null) return;
      setActiveId(null);
    }, 140);
  }

  latestClose.current = close;

  useEffect(() => {
    if (activeId === null) return undefined;
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape') return;
      event.stopPropagation();
      latestClose.current(true);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeId]);

  const activePin = activeNote === null ? null : notePinBox(activeNote, viewport);
  const cardAt = activePin === null || cardSize === null ? null : noteCardBox(activePin, cardSize, pane);

  return (
    <div className="art-note-layer" ref={layerRef} role="group" aria-label={t('panel.notes')} data-testid="mockup-note-layer">
      {notes.map((note) => {
        const box = notePinBox(note, viewport);
        return (
          <button
            key={note.nodeId}
            type="button"
            className="art-note-pin"
            style={{ left: box.left, top: box.top, width: box.width, height: box.height }}
            aria-label={t('panel.showNote') + ': ' + note.title}
            aria-expanded={activeId === note.nodeId}
            aria-controls={cardId}
            data-testid={'mockup-note-pin-' + note.nodeId}
            onPointerEnter={(event) => show(note, event.currentTarget)}
            onPointerLeave={scheduleHide}
            onFocus={(event) => {
              if (suppressFocus.current) return;
              show(note, event.currentTarget);
            }}
            onBlur={scheduleHide}
            onPointerDown={(event) => event.stopPropagation()}
            onClick={(event) => {
              event.stopPropagation();
              toggle(note, event.currentTarget);
            }}
          />
        );
      })}
      {activeNote === null ? null : (
        <div
          id={cardId}
          ref={cardRef}
          className="art-note-card"
          role="dialog"
          aria-labelledby={titleId}
          aria-describedby={textId}
          data-testid="mockup-note-card"
          style={cardAt === null ? { visibility: 'hidden' } : { left: cardAt.left, top: cardAt.top }}
          onPointerEnter={clearHide}
          onPointerLeave={scheduleHide}
        >
          <button
            ref={closeButtonRef}
            type="button"
            className="art-note-card-close"
            aria-label={t('panel.closeNote')}
            data-testid="mockup-note-card-close"
            onClick={() => close(true)}
          >
            ×
          </button>
          <p className="art-note-card-kicker">{t('panel.note')}</p>
          <h3 className="art-note-card-title" id={titleId}>{activeNote.title}</h3>
          <p className="art-note-card-text" id={textId}>{activeNote.text}</p>
        </div>
      )}
    </div>
  );
}
