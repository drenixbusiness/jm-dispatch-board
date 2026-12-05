import { useId, useRef, useState } from 'react';
import {
  ERRORS,
  loadSpanDays,
  loadWarningDays,
  parseMiles,
  TEXT_LIMITS,
  type TruckRow,
} from '@jm/shared';
import { ApiError } from '../lib/api';
import { useErrorText } from '../lib/auth';
import { useLive } from '../lib/live';
import { useToast } from '../lib/toast';
import { LoadDateWarning, type LoadData } from './LoadDetails';
import { Modal } from './Modal';

const FIELDS = [
  ['load', 'Load ID'],
  ['trailer_id', 'Trailer ID'],
  ['deadhead_miles', 'Deadhead miles'],
  ['loaded_miles', 'Loaded miles'],
  ['pickup_date', 'LOT PU date'],
  ['delivery_date', 'LOT Del date'],
] as const;

type Draft = Record<(typeof FIELDS)[number][0], string>;

export function LoadDetailsDialog({
  data,
  title,
  onSave,
  onClose,
}: {
  data: LoadData;
  title: string;
  onSave: (changes: Partial<Draft>) => Promise<void>;
  onClose: () => void;
}) {
  const [initial] = useState(
    () => Object.fromEntries(FIELDS.map(([f]) => [f, String(data[f] ?? '')])) as Draft,
  );
  const [draft, setDraft] = useState(initial);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<{ field?: string; message: string } | null>(null);
  const toast = useToast();
  const formatError = useErrorText();
  const returnFocus = useRef(document.activeElement);
  const formId = useId();
  const hasDeadhead = parseMiles(draft.deadhead_miles);
  const canEnterLoaded = hasDeadhead.ok && (hasDeadhead.value ?? 0) > 0;
  const requireTrailer =
    !!draft.load.trim() && (draft.load !== initial.load || draft.trailer_id !== initial.trailer_id);
  const close = () => {
    onClose();
    requestAnimationFrame(() => {
      if (returnFocus.current instanceof HTMLElement) returnFocus.current.focus();
    });
  };

  const submit = async () => {
    if (saving) return;
    const deadheadChanged = draft.deadhead_miles !== initial.deadhead_miles;
    const loadedChanged = draft.loaded_miles !== initial.loaded_miles;
    if (
      (deadheadChanged && hasDeadhead.ok && hasDeadhead.value === 0) ||
      ((deadheadChanged || loadedChanged) && draft.loaded_miles !== '' && !canEnterLoaded)
    ) {
      setError({ field: 'deadhead_miles', message: ERRORS['VAL-006'].ui });
      return;
    }
    if ((loadSpanDays(draft) ?? 0) < 0) {
      setError({ field: 'delivery_date', message: ERRORS['VAL-007'].ui });
      return;
    }
    const changes: Partial<Draft> = Object.fromEntries(
      FIELDS.filter(([f]) => initial[f] !== draft[f]).map(([f]) => [f, draft[f]]),
    );
    if (Object.keys(changes).length === 0) return close();
    setSaving(true);
    setError(null);
    try {
      await onSave(changes.load === undefined ? changes : draft);
      const days = loadWarningDays(draft);
      if (days !== null && (changes.pickup_date || changes.delivery_date)) {
        toast({
          title: 'Load saved with a date warning',
          description: `${days} days from pickup to delivery.`,
          tone: 'error',
        });
      }
      close();
    } catch (e) {
      setError({
        field: e instanceof ApiError ? e.body?.field : undefined,
        message:
          e instanceof ApiError && e.code === 'VER-001'
            ? 'This truck changed while you were editing. Reopen load details to get the latest values.'
            : formatError(e),
      });
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open
      title={title}
      onOpenChange={(open) => {
        if (!open && !saving) close();
      }}
    >
      <form
        data-load-editor
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <fieldset disabled={saving} className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2">
          {FIELDS.map(([f, label]) => {
            const isDate = f.endsWith('_date');
            const isMiles = f.endsWith('_miles');
            const id = `${formId}-${f}`;
            const fieldError = error?.field === f ? error.message : null;
            return (
              <div key={f} className="flex min-w-0 flex-col gap-1 text-[13px] font-medium">
                <label htmlFor={id}>{label}</label>
                <input
                  id={id}
                  className={`input min-h-11 min-w-0 max-w-full text-base disabled:opacity-60 sm:text-sm ${
                    f === 'trailer_id' && loadWarningDays(draft) !== null
                      ? '!border-danger !text-danger'
                      : ''
                  }`}
                  type={isDate ? 'date' : 'text'}
                  inputMode={isMiles ? 'numeric' : undefined}
                  maxLength={isMiles ? 20 : TEXT_LIMITS.load}
                  value={draft[f]}
                  required={f === 'trailer_id' && requireTrailer}
                  disabled={f === 'loaded_miles' && !canEnterLoaded}
                  aria-invalid={!!fieldError || undefined}
                  aria-describedby={fieldError ? `${id}-error` : undefined}
                  onChange={(e) => {
                    const value = e.currentTarget.value;
                    const replacesLoad =
                      f === 'load' && initial.load && draft.load === initial.load;
                    setDraft(
                      replacesLoad
                        ? {
                            load: value,
                            trailer_id: '',
                            deadhead_miles: '',
                            loaded_miles: '',
                            pickup_date: '',
                            delivery_date: '',
                          }
                        : { ...draft, [f]: value },
                    );
                    if (error) setError(null);
                  }}
                />
                {fieldError && (
                  <span id={`${id}-error`} role="alert" className="text-danger">
                    {fieldError}
                  </span>
                )}
              </div>
            );
          })}
        </fieldset>
        {typeof data.miles === 'number' &&
          typeof data.deadhead_miles !== 'number' &&
          typeof data.loaded_miles !== 'number' && (
            <p className="mt-2 text-[12px] text-muted">
              Previously recorded total: {data.miles} mi
            </p>
          )}
        <div aria-live="polite" className="mt-3 text-[13px]">
          <LoadDateWarning data={draft} />
        </div>
        {error && (!error.field || !FIELDS.some(([f]) => f === error.field)) && (
          <p role="alert" className="mt-2 text-danger">
            {error.message}
          </p>
        )}
        <div className="mt-4 flex flex-wrap justify-end gap-2">
          <button type="button" className="btn min-h-11" disabled={saving} onClick={close}>
            Cancel
          </button>
          <button className="btn btn-primary min-h-11" disabled={saving}>
            {saving ? 'Saving…' : 'Save load details'}
          </button>
        </div>
      </form>
    </Modal>
  );
}

export function BoardLoadDialog({ truck, onClose }: { truck: TruckRow; onClose: () => void }) {
  const { saveLoad } = useLive();
  const [base] = useState(truck);
  return (
    <LoadDetailsDialog
      data={truck}
      title={`Load details · Unit ${truck.unit}`}
      onSave={(changes) => saveLoad(base, changes)}
      onClose={onClose}
    />
  );
}
