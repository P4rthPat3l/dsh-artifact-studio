import { useState } from 'react';
import {
  Button,
  IconPlusOutlineRegular,
  IconTrashOutlineRegular,
  Menu,
} from '@deepseek-ai/dsh-client-ui-primitives';
import { COLOR_ROLES } from '../contract.js';
import type { TokenColors } from '../contract.js';
import type {
  BlendModeValue,
  CornerKey,
  CornerValues,
  DesignCanvasHandle,
  EffectPatch,
  EffectRow,
  EffectViewType,
  PaintKind,
  PaintPatch,
  PaintRow,
  PaintStop,
  PaintViewType,
  StrokeRow,
} from './canvas/entry.js';
import { ColorField, HEX_COLOR, NumberField } from './design-fields.js';
import type { Translator } from './harness.js';
import { IconEye, IconEyeOff } from './icons.jsx';

/** The paint kinds the type select offers. */
const PAINT_TYPES: readonly { value: PaintViewType; label: string }[] = [
  { value: 'SOLID', label: 'panel.paintSolid' },
  { value: 'GRADIENT_LINEAR', label: 'panel.paintLinear' },
  { value: 'GRADIENT_RADIAL', label: 'panel.paintRadial' },
  { value: 'GRADIENT_ANGULAR', label: 'panel.paintAngular' },
  { value: 'GRADIENT_DIAMOND', label: 'panel.paintDiamond' },
];

/** The effect kinds the add menu offers. */
const EFFECT_TYPES: readonly { value: EffectViewType; label: string }[] = [
  { value: 'DROP_SHADOW', label: 'panel.effectDropShadow' },
  { value: 'INNER_SHADOW', label: 'panel.effectInnerShadow' },
  { value: 'LAYER_BLUR', label: 'panel.effectLayerBlur' },
  { value: 'BACKGROUND_BLUR', label: 'panel.effectBackgroundBlur' },
  { value: 'FOREGROUND_BLUR', label: 'panel.effectForegroundBlur' },
];

/** The blend modes the select offers. */
const BLEND_MODES: readonly { value: BlendModeValue; label: string }[] = [
  { value: 'NORMAL', label: 'blend.normal' },
  { value: 'DARKEN', label: 'blend.darken' },
  { value: 'MULTIPLY', label: 'blend.multiply' },
  { value: 'COLOR_BURN', label: 'blend.colorBurn' },
  { value: 'LIGHTEN', label: 'blend.lighten' },
  { value: 'SCREEN', label: 'blend.screen' },
  { value: 'COLOR_DODGE', label: 'blend.colorDodge' },
  { value: 'OVERLAY', label: 'blend.overlay' },
  { value: 'SOFT_LIGHT', label: 'blend.softLight' },
  { value: 'HARD_LIGHT', label: 'blend.hardLight' },
  { value: 'DIFFERENCE', label: 'blend.difference' },
  { value: 'EXCLUSION', label: 'blend.exclusion' },
  { value: 'HUE', label: 'blend.hue' },
  { value: 'SATURATION', label: 'blend.saturation' },
  { value: 'COLOR', label: 'blend.color' },
  { value: 'LUMINOSITY', label: 'blend.luminosity' },
  { value: 'PASS_THROUGH', label: 'blend.passThrough' },
];

/** The four corners the inspector edits, in reading order. */
const CORNERS: readonly { key: CornerKey; label: string }[] = [
  { key: 'topLeft', label: 'panel.cornerTL' },
  { key: 'topRight', label: 'panel.cornerTR' },
  { key: 'bottomRight', label: 'panel.cornerBR' },
  { key: 'bottomLeft', label: 'panel.cornerBL' },
];

/** Whether a row carries stroke geometry. */
function isStrokeRow(row: PaintRow): row is StrokeRow {
  return 'weight' in row;
}

/** The paint kind a select value names, or null for a value the inspector does not offer. */
function paintTypeOf(value: string): PaintViewType | null {
  if (value === 'SOLID' || value === 'GRADIENT_LINEAR' || value === 'GRADIENT_RADIAL' || value === 'GRADIENT_ANGULAR' || value === 'GRADIENT_DIAMOND') return value;
  return null;
}

/** The stroke alignment a select value names. */
function alignOf(value: string): StrokeRow['align'] | null {
  return value === 'INSIDE' || value === 'CENTER' || value === 'OUTSIDE' ? value : null;
}

/** The stroke cap a select value names. */
function capOf(value: string): StrokeRow['cap'] | null {
  return value === 'NONE' || value === 'ROUND' || value === 'SQUARE' ? value : null;
}

/** The stroke join a select value names. */
function joinOf(value: string): StrokeRow['join'] | null {
  return value === 'MITER' || value === 'BEVEL' || value === 'ROUND' ? value : null;
}

/** The dash preset a select value names. */
function dashOf(value: string): StrokeRow['dash'] | null {
  return value === 'solid' || value === 'dashed' || value === 'dotted' ? value : null;
}

/** The effect kind a select or menu value names. */
function effectTypeOf(value: string): EffectViewType | null {
  return value === 'DROP_SHADOW' || value === 'INNER_SHADOW' || value === 'LAYER_BLUR' || value === 'BACKGROUND_BLUR' || value === 'FOREGROUND_BLUR' ? value : null;
}

/** The blend mode a select value names. */
function blendOf(value: string): BlendModeValue | null {
  const found = BLEND_MODES.find((mode) => mode.value === value);
  return found === undefined ? null : found.value;
}

/** A section heading with its add button. */
function SectionHead({ label, addLabel, testId, onAdd }: {
  label: string;
  addLabel: string;
  testId: string;
  onAdd(): void;
}) {
  return (
    <div className="art-inspector-group-head">
      <h3 className="art-inspector-heading">{label}</h3>
      <Button size="sm" className="art-inspector-action" aria-label={addLabel} data-testid={testId} onClick={onAdd}>
        <IconPlusOutlineRegular size={14} />
      </Button>
    </div>
  );
}

/** The palette swatches, shared by every paint list. */
function Swatches({ t, palette, kind, onPick }: {
  t: Translator;
  palette: TokenColors | null;
  kind: PaintKind;
  onPick(hex: string): void;
}) {
  return (
    <div className="art-inspector-swatches">
      {COLOR_ROLES.map((role) => {
        const value = palette?.[role];
        return value === undefined || !HEX_COLOR.test(value) ? null : (
          <button
            key={role}
            type="button"
            className="art-inspector-swatch"
            style={{ background: value }}
            title={t('design.color.' + role)}
            aria-label={t('design.color.' + role)}
            data-testid={'mockup-' + kind + '-swatch-' + role}
            onClick={() => onPick(value)}
          />
        );
      })}
    </div>
  );
}

/** One fill or stroke list. A null row list means a mixed selection, edited one color at a time. */
export function PaintsSection({ t, kind, rows, bulkHex, handle, palette }: {
  t: Translator;
  kind: PaintKind;
  rows: readonly PaintRow[] | null;
  bulkHex: string | null;
  handle: DesignCanvasHandle;
  palette: TokenColors | null;
}) {
  const label = t(kind === 'fill' ? 'panel.fill' : 'panel.stroke');
  const list = rows ?? [];
  const bulk = rows === null;
  const pick = (hex: string): void => {
    if (bulk) {
      handle.setColor(kind, hex, true);
      return;
    }
    const first = list[0];
    if (first === undefined) {
      handle.addPaint(kind, hex);
      return;
    }
    if (first.type === 'SOLID') {
      handle.setPaint(kind, 0, { color: hex }, true);
      return;
    }
    if (first.stops !== null && first.stops.length > 0) {
      handle.setPaint(kind, 0, { stops: first.stops.map((stop, index) => index === 0 ? { ...stop, color: hex } : stop) }, true);
    }
  };
  return (
    <section className="art-inspector-group">
      {bulk
        ? <h3 className="art-inspector-heading">{label}</h3>
        : <SectionHead label={label} addLabel={t(kind === 'fill' ? 'panel.addFill' : 'panel.addStroke')} testId={'mockup-' + kind + '-add-button'} onAdd={() => handle.addPaint(kind)} />}
      {bulk ? (
        <ColorField
          t={t}
          label={label}
          hex={bulkHex}
          testId={'mockup-' + kind + '-bulk'}
          onInput={(hex) => handle.setColor(kind, hex, false)}
          onCommit={(hex) => handle.setColor(kind, hex, true)}
        />
      ) : list.length === 0 ? (
        <p className="art-inspector-hint">{t('panel.noPaints')}</p>
      ) : list.map((row, index) => (
        <PaintRowEditor
          key={kind + '-' + String(index)}
          t={t}
          kind={kind}
          row={row}
          index={index}
          handle={handle}
        />
      ))}
      <Swatches t={t} palette={palette} kind={kind} onPick={pick} />
    </section>
  );
}

/** One paint row: its kind, color, alpha, and, for strokes, its geometry. */
function PaintRowEditor({ t, kind, row, index, handle }: {
  t: Translator;
  kind: PaintKind;
  row: PaintRow;
  index: number;
  handle: DesignCanvasHandle;
}) {
  const prefix = 'mockup-' + kind + '-' + String(index);
  const stops = row.stops ?? [];
  const gradient = row.stops !== null;
  const update = (patch: PaintPatch, commit: boolean): void => {
    handle.setPaint(kind, index, patch, commit);
  };
  const updateStops = (next: readonly PaintStop[], commit: boolean): void => {
    update({ stops: [...next] }, commit);
  };
  const changeStop = (stopIndex: number, patch: Partial<PaintStop>, commit: boolean): void => {
    updateStops(stops.map((stop, current) => current === stopIndex ? { ...stop, ...patch } : stop), commit);
  };
  return (
    <div className="art-paint-row" data-testid={prefix + '-row'}>
      <div className="art-paint-head">
        <select
          className="art-select art-inspector-select art-paint-type"
          aria-label={t('panel.paintType')}
          value={row.type}
          disabled={row.type === 'OTHER'}
          data-testid={prefix + '-type'}
          onChange={(event) => {
            const type = paintTypeOf(event.target.value);
            if (type === null) return;
            const patch: PaintPatch = { type };
            if (type !== 'SOLID' && stops.length > 0) patch.stops = stops;
            update(patch, true);
          }}
        >
          {PAINT_TYPES.map((type) => <option key={type.value} value={type.value}>{t(type.label)}</option>)}
          {row.type === 'OTHER' ? <option value="OTHER">{t('panel.paintOther')}</option> : null}
        </select>
        <Button
          size="sm"
          className="art-layer-action"
          aria-label={t(row.visible ? 'panel.hide' : 'panel.show')}
          aria-pressed={!row.visible}
          data-testid={prefix + '-visible-button'}
          onClick={() => update({ visible: !row.visible }, true)}
        >
          {row.visible ? <IconEye size={13} /> : <IconEyeOff size={13} />}
        </Button>
        <Button
          size="sm"
          className="art-layer-action"
          aria-label={t('panel.removePaint')}
          data-testid={prefix + '-remove-button'}
          onClick={() => handle.removePaint(kind, index)}
        >
          <IconTrashOutlineRegular size={13} />
        </Button>
      </div>
      {row.type === 'SOLID' ? (
        <ColorField
          t={t}
          label={t('panel.paintColor')}
          hex={row.color}
          testId={prefix + '-color'}
          onInput={(hex) => update({ color: hex }, false)}
          onCommit={(hex) => update({ color: hex }, true)}
        />
      ) : null}
      {gradient ? (
        <div className="art-paint-stops">
          <span className="art-inspector-field-label">{t('panel.gradientStops')}</span>
          {stops.map((stop, stopIndex) => (
            <div className="art-paint-stop" key={stopIndex} data-testid={prefix + '-stop-' + String(stopIndex)}>
              <ColorField
                t={t}
                label={t('panel.stop') + ' ' + String(stopIndex + 1)}
                hex={stop.color}
                testId={prefix + '-stop-' + String(stopIndex) + '-color'}
                onInput={(hex) => changeStop(stopIndex, { color: hex }, false)}
                onCommit={(hex) => changeStop(stopIndex, { color: hex }, true)}
              />
              <NumberField
                t={t}
                label={t('panel.stopPosition')}
                value={stop.position}
                mixed={false}
                min={0}
                max={100}
                testId={prefix + '-stop-' + String(stopIndex) + '-position'}
                onPreview={(value) => changeStop(stopIndex, { position: value }, false)}
                onCommit={(value) => changeStop(stopIndex, { position: value }, true)}
              />
              <NumberField
                t={t}
                label={t('panel.alpha')}
                value={stop.alpha}
                mixed={false}
                min={0}
                max={100}
                testId={prefix + '-stop-' + String(stopIndex) + '-alpha'}
                onPreview={(value) => changeStop(stopIndex, { alpha: value }, false)}
                onCommit={(value) => changeStop(stopIndex, { alpha: value }, true)}
              />
              <Button
                size="sm"
                className="art-layer-action"
                aria-label={t('panel.removeStop')}
                disabled={stops.length <= 2}
                data-testid={prefix + '-stop-' + String(stopIndex) + '-remove-button'}
                onClick={() => updateStops(stops.filter((_, current) => current !== stopIndex), true)}
              >
                <IconTrashOutlineRegular size={13} />
              </Button>
            </div>
          ))}
          <div className="art-paint-stop-actions">
            <Button
              size="sm"
              variant="outline"
              data-testid={prefix + '-add-stop-button'}
              onClick={() => {
                const last = stops[stops.length - 1];
                const before = stops[stops.length - 2];
                const position = last === undefined || before === undefined ? 50 : (last.position + before.position) / 2;
                const next = [...stops, { color: last?.color ?? row.color, alpha: last?.alpha ?? 100, position }];
                next.sort((left, right) => left.position - right.position);
                updateStops(next, true);
              }}
            >
              {t('panel.addStop')}
            </Button>
            {row.type === 'GRADIENT_LINEAR' ? (
              <NumberField
                t={t}
                label={t('panel.angle')}
                value={row.angle ?? 0}
                mixed={row.angle === null}
                min={0}
                max={360}
                testId={prefix + '-angle'}
                onPreview={(value) => update({ angle: value }, false)}
                onCommit={(value) => update({ angle: value }, true)}
              />
            ) : null}
          </div>
        </div>
      ) : null}
      <div className="art-inspector-grid art-paint-fields">
        <NumberField
          t={t}
          label={t('panel.alpha')}
          value={row.alpha}
          mixed={false}
          min={0}
          max={100}
          testId={prefix + '-alpha'}
          onPreview={(value) => update({ alpha: value }, false)}
          onCommit={(value) => update({ alpha: value }, true)}
        />
        {kind === 'stroke' && isStrokeRow(row) ? (
          <>
            <NumberField
              t={t}
              label={t('panel.strokeWeight')}
              value={row.weight}
              mixed={false}
              min={0}
              step={0.5}
              testId={prefix + '-weight'}
              onPreview={(value) => update({ weight: value }, false)}
              onCommit={(value) => update({ weight: value }, true)}
            />
            <label className="art-inspector-field">
              <span className="art-inspector-field-label">{t('panel.strokeAlign')}</span>
              <select
                className="art-select art-inspector-select"
                aria-label={t('panel.strokeAlign')}
                value={row.align}
                data-testid={prefix + '-align'}
                onChange={(event) => {
                  const align = alignOf(event.target.value);
                  if (align !== null) update({ align }, true);
                }}
              >
                <option value="INSIDE">{t('panel.alignInside')}</option>
                <option value="CENTER">{t('panel.alignCenter')}</option>
                <option value="OUTSIDE">{t('panel.alignOutside')}</option>
              </select>
            </label>
            <label className="art-inspector-field">
              <span className="art-inspector-field-label">{t('panel.strokeDash')}</span>
              <select
                className="art-select art-inspector-select"
                aria-label={t('panel.strokeDash')}
                value={row.dash}
                data-testid={prefix + '-dash'}
                onChange={(event) => {
                  const dash = dashOf(event.target.value);
                  if (dash !== null) update({ dash }, true);
                }}
              >
                <option value="solid">{t('panel.dashSolid')}</option>
                <option value="dashed">{t('panel.dashDashed')}</option>
                <option value="dotted">{t('panel.dashDotted')}</option>
              </select>
            </label>
            <label className="art-inspector-field">
              <span className="art-inspector-field-label">{t('panel.strokeCap')}</span>
              <select
                className="art-select art-inspector-select"
                aria-label={t('panel.strokeCap')}
                value={row.cap}
                data-testid={prefix + '-cap'}
                onChange={(event) => {
                  const cap = capOf(event.target.value);
                  if (cap !== null) update({ cap }, true);
                }}
              >
                <option value="NONE">{t('panel.capButt')}</option>
                <option value="ROUND">{t('panel.capRound')}</option>
                <option value="SQUARE">{t('panel.capSquare')}</option>
              </select>
            </label>
            <label className="art-inspector-field">
              <span className="art-inspector-field-label">{t('panel.strokeJoin')}</span>
              <select
                className="art-select art-inspector-select"
                aria-label={t('panel.strokeJoin')}
                value={row.join}
                data-testid={prefix + '-join'}
                onChange={(event) => {
                  const join = joinOf(event.target.value);
                  if (join !== null) update({ join }, true);
                }}
              >
                <option value="MITER">{t('panel.joinMiter')}</option>
                <option value="BEVEL">{t('panel.joinBevel')}</option>
                <option value="ROUND">{t('panel.joinRound')}</option>
              </select>
            </label>
          </>
        ) : null}
      </div>
    </div>
  );
}

/** One effect list, with the add menu the engine's effect kinds need. */
export function EffectsSection({ t, rows, handle }: {
  t: Translator;
  rows: readonly EffectRow[] | null;
  handle: DesignCanvasHandle;
}) {
  const [menu, setMenu] = useState(false);
  if (rows === null) return null;
  return (
    <section className="art-inspector-group">
      <div className="art-inspector-group-head">
        <h3 className="art-inspector-heading">{t('panel.effects')}</h3>
        <Menu
          open={menu}
          onClose={() => setMenu(false)}
          items={EFFECT_TYPES.map((type) => ({ id: type.value, label: t(type.label) }))}
          onSelect={(id) => {
            setMenu(false);
            const type = effectTypeOf(id);
            if (type !== null) handle.addEffect(type);
          }}
          align="end"
          portal
          autoFocus
          anchor={(
            <Button
              size="sm"
              className="art-inspector-action"
              aria-label={t('panel.addEffect')}
              aria-haspopup="menu"
              aria-expanded={menu}
              data-testid="mockup-effect-add-button"
              onClick={() => setMenu((open) => !open)}
            >
              <IconPlusOutlineRegular size={14} />
            </Button>
          )}
        />
      </div>
      {rows.length === 0 ? <p className="art-inspector-hint">{t('panel.noEffects')}</p> : rows.map((row, index) => (
        <EffectRowEditor key={index} t={t} row={row} index={index} handle={handle} />
      ))}
    </section>
  );
}

/** One effect row: its kind, its color, and the fields its kind draws. */
function EffectRowEditor({ t, row, index, handle }: {
  t: Translator;
  row: EffectRow;
  index: number;
  handle: DesignCanvasHandle;
}) {
  const prefix = 'mockup-effect-' + String(index);
  const shadow = row.type === 'DROP_SHADOW' || row.type === 'INNER_SHADOW';
  const update = (patch: EffectPatch, commit: boolean): void => {
    handle.setEffect(index, patch, commit);
  };
  return (
    <div className="art-paint-row" data-testid={prefix + '-row'}>
      <div className="art-paint-head">
        <select
          className="art-select art-inspector-select art-paint-type"
          aria-label={t('panel.effectType')}
          value={row.type}
          data-testid={prefix + '-type'}
          onChange={(event) => {
            const type = effectTypeOf(event.target.value);
            if (type !== null) update({ type }, true);
          }}
        >
          {EFFECT_TYPES.map((type) => <option key={type.value} value={type.value}>{t(type.label)}</option>)}
        </select>
        <Button
          size="sm"
          className="art-layer-action"
          aria-label={t(row.visible ? 'panel.hide' : 'panel.show')}
          aria-pressed={!row.visible}
          data-testid={prefix + '-visible-button'}
          onClick={() => update({ visible: !row.visible }, true)}
        >
          {row.visible ? <IconEye size={13} /> : <IconEyeOff size={13} />}
        </Button>
        <Button
          size="sm"
          className="art-layer-action"
          aria-label={t('panel.removeEffect')}
          data-testid={prefix + '-remove-button'}
          onClick={() => handle.removeEffect(index)}
        >
          <IconTrashOutlineRegular size={13} />
        </Button>
      </div>
      {shadow ? (
        <ColorField
          t={t}
          label={t('panel.effectColor')}
          hex={row.color}
          testId={prefix + '-color'}
          onInput={(hex) => update({ color: hex }, false)}
          onCommit={(hex) => update({ color: hex }, true)}
        />
      ) : null}
      <div className="art-inspector-grid">
        {shadow ? (
          <>
            <NumberField t={t} label={t('panel.effectX')} value={row.x} mixed={false} testId={prefix + '-x'} onPreview={(value) => update({ x: value }, false)} onCommit={(value) => update({ x: value }, true)} />
            <NumberField t={t} label={t('panel.effectY')} value={row.y} mixed={false} testId={prefix + '-y'} onPreview={(value) => update({ y: value }, false)} onCommit={(value) => update({ y: value }, true)} />
          </>
        ) : null}
        <NumberField t={t} label={t('panel.effectBlur')} value={row.blur} mixed={false} min={0} testId={prefix + '-blur'} onPreview={(value) => update({ blur: value }, false)} onCommit={(value) => update({ blur: value }, true)} />
        {shadow ? (
          <NumberField t={t} label={t('panel.effectSpread')} value={row.spread} mixed={false} testId={prefix + '-spread'} onPreview={(value) => update({ spread: value }, false)} onCommit={(value) => update({ spread: value }, true)} />
        ) : null}
        {shadow ? (
          <NumberField t={t} label={t('panel.alpha')} value={row.alpha} mixed={false} min={0} max={100} testId={prefix + '-alpha'} onPreview={(value) => update({ alpha: value }, false)} onCommit={(value) => update({ alpha: value }, true)} />
        ) : null}
      </div>
    </div>
  );
}

/** The blend mode select, shared by one layer and a selection. */
export function BlendField({ t, value, onChange }: {
  t: Translator;
  value: BlendModeValue | null;
  onChange(value: BlendModeValue): void;
}) {
  return (
    <label className="art-inspector-field">
      <span className="art-inspector-field-label">{t('panel.blend')}</span>
      <select
        className="art-select art-inspector-select"
        aria-label={t('panel.blend')}
        value={value ?? ''}
        data-testid="mockup-blend-select"
        onChange={(event) => {
          const mode = blendOf(event.target.value);
          if (mode !== null) onChange(mode);
        }}
      >
        {value === null ? <option value="">{t('panel.mixed')}</option> : null}
        {BLEND_MODES.map((mode) => <option key={mode.value} value={mode.value}>{t(mode.label)}</option>)}
      </select>
    </label>
  );
}

/** The four per-corner radius fields. */
export function CornerFields({ t, corners, onPreview, onCommit }: {
  t: Translator;
  corners: CornerValues;
  onPreview(corner: CornerKey, value: number): void;
  onCommit(corner: CornerKey, value: number, previous: number): void;
}) {
  return (
    <div className="art-inspector-grid art-inspector-corners">
      {CORNERS.map((corner) => (
        <NumberField
          key={corner.key}
          t={t}
          label={t(corner.label)}
          value={corners[corner.key]}
          mixed={corners[corner.key] === null}
          min={0}
          testId={'mockup-corner-' + corner.key}
          onPreview={(value) => onPreview(corner.key, value)}
          onCommit={(value, previous) => onCommit(corner.key, value, previous)}
        />
      ))}
    </div>
  );
}
