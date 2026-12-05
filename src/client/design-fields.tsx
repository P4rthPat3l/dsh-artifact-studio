import { useEffect, useRef, useState } from 'react';
import { Input } from '@deepseek-ai/dsh-client-ui-primitives';
import type { Translator } from './harness.js';

/** The hex shape the color inputs accept and show. */
export const HEX_COLOR = /^#[0-9a-f]{6}$/;

/** A numeric field that previews while typing and commits once on Enter or blur. */
export function NumberField({ t, label, value, mixed, min, max, step = 1, testId, onPreview, onCommit }: {
  t: Translator;
  label: string;
  value: number | null;
  mixed: boolean;
  min?: number;
  max?: number;
  step?: number;
  testId?: string;
  onPreview(value: number): void;
  onCommit(value: number, previous: number): void;
}) {
  const [draft, setDraft] = useState('');
  const focused = useRef(false);
  const previous = useRef(0);
  const changed = useRef(false);
  const skipBlur = useRef(false);
  const shown = value === null ? '' : String(value);

  useEffect(() => {
    if (!focused.current) setDraft(value === null ? '' : String(value));
  }, [value]);

  const restore = (): void => setDraft(value === null ? '' : String(value));

  const finish = (): void => {
    focused.current = false;
    const next = Number(draft);
    if (draft.trim() === '' || !Number.isFinite(next)) {
      restore();
      if (changed.current) onCommit(previous.current, previous.current);
      changed.current = false;
      return;
    }
    if (changed.current) onCommit(next, previous.current);
    changed.current = false;
  };

  return (
    <label className="art-inspector-field">
      <span className="art-inspector-field-label">{label}</span>
      <Input
        className="art-inspector-input"
        aria-label={label}
        type="number"
        inputMode="decimal"
        min={min}
        max={max}
        step={step}
        value={draft}
        placeholder={mixed ? t('panel.mixed') : shown === '' ? t('panel.mixed') : undefined}
        data-testid={testId}
        onFocus={() => {
          focused.current = true;
          previous.current = value ?? 0;
          changed.current = false;
          setDraft(value === null ? '' : String(value));
        }}
        onChange={(event) => {
          const text = event.target.value;
          setDraft(text);
          const next = Number(text);
          if (text.trim() !== '' && Number.isFinite(next)) {
            changed.current = true;
            onPreview(next);
          }
        }}
        onBlur={() => {
          if (skipBlur.current) {
            skipBlur.current = false;
            focused.current = false;
            restore();
            return;
          }
          finish();
        }}
        onKeyDown={(event) => {
          if (event.key === 'Enter') {
            event.preventDefault();
            event.currentTarget.blur();
          } else if (event.key === 'Escape') {
            event.preventDefault();
            restore();
            if (changed.current) onCommit(previous.current, previous.current);
            changed.current = false;
            skipBlur.current = true;
            event.currentTarget.blur();
          }
        }}
      />
    </label>
  );
}

/**
 * One color: a picker plus a typed hex entry. The text field previews while
 * typing and commits one final color on blur.
 */
export function ColorField({ t, label, hex, testId, onInput, onCommit }: {
  t: Translator;
  label: string;
  hex: string | null;
  testId?: string;
  onInput(hex: string): void;
  onCommit(hex: string): void;
}) {
  const [draft, setDraft] = useState('');
  const focused = useRef(false);
  const first = useRef<string | null>(null);
  const lastInput = useRef<string | null>(null);
  const shown = hex ?? '';
  const value = focused.current ? draft : shown;
  const parse = (text: string): string | null => {
    const next = text.trim().toLowerCase();
    return HEX_COLOR.test(next) ? next : null;
  };
  useEffect(() => { if (!focused.current) setDraft(''); }, [hex]);
  return (
    <label className="art-inspector-field">
      <span className="art-inspector-field-label">{label}</span>
      <input
        type="color"
        className="art-inspector-color"
        aria-label={label}
        value={hex !== null && HEX_COLOR.test(hex) ? hex : '#000000'}
        disabled={hex === null}
        data-testid={testId === undefined ? undefined : testId + '-color'}
        onFocus={() => { first.current = hex; }}
        onInput={(event) => {
          const next = event.currentTarget.value.toLowerCase();
          lastInput.current = next;
          onInput(next);
        }}
        onChange={(event) => {
          const next = event.currentTarget.value.toLowerCase();
          lastInput.current = next;
          onCommit(next);
        }}
      />
      <Input
        className="art-inspector-input"
        aria-label={label + ' CSS'}
        type="text"
        value={value}
        placeholder={hex === null ? t('panel.mixed') : undefined}
        data-testid={testId === undefined ? undefined : testId + '-hex'}
        onFocus={() => { focused.current = true; first.current = hex; lastInput.current = null; setDraft(''); }}
        onChange={(event) => {
          setDraft(event.target.value);
          const next = parse(event.target.value);
          if (next !== null) { lastInput.current = next; onInput(next); }
        }}
        onBlur={() => {
          focused.current = false;
          const next = parse(draft) ?? lastInput.current;
          setDraft('');
          if (next !== null) onCommit(next);
        }}
        onKeyDown={(event) => {
          if (event.key === 'Enter') {
            event.preventDefault();
            event.currentTarget.blur();
          } else if (event.key === 'Escape') {
            setDraft('');
            const revert = first.current;
            lastInput.current = null;
            if (revert !== null) onCommit(revert);
            event.currentTarget.blur();
          }
        }}
      />
    </label>
  );
}
