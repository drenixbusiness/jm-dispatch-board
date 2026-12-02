/**
 * Dropdown in the Glass style (instead of the browser's own list). Keyboard as a native select:
 * Up/Down/Enter/Space open it, arrows, Home/End and Page Up/Down move, Enter/Space/Tab choose,
 * Esc closes, typing letters jumps to the first matching option. Focus stays on the button and
 * the list follows with aria-activedescendant. On phones the list is a bottom sheet.
 */
import { Check, ChevronDown } from 'lucide-react';
import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { Floating } from './Floating';

export interface SelectOption {
  value: string;
  label: string;
  /** Second, smaller line under the label. */
  hint?: string;
}

const SIZES = {
  sm: 'h-8 rounded-[12px] pl-3 pr-2 text-[12.5px]',
  md: 'h-9 rounded-[12px] pl-3 pr-2 text-[13px] max-sm:h-11',
  lg: 'h-11 rounded-[12px] pl-3 pr-2.5 text-[14px]',
  pill: 'h-8 rounded-[16px] pl-3.5 pr-2.5 text-[12.5px] font-medium max-sm:h-10',
};

export function Select({
  value,
  onChange,
  options,
  label,
  placeholder = 'Choose…',
  size = 'md',
  disabled,
  className = '',
  triggerClassName,
  renderValue,
  listMinWidth = 180,
}: {
  value: string;
  onChange: (value: string) => void;
  options: readonly SelectOption[];
  /** Accessible name (also the title of the phone sheet). */
  label: string;
  placeholder?: string;
  size?: keyof typeof SIZES;
  disabled?: boolean;
  className?: string;
  /** Replaces the default look of the button (compact cells). */
  triggerClassName?: string;
  /** Replaces the text shown in the button. */
  renderValue?: (o: SelectOption | undefined) => ReactNode;
  listMinWidth?: number;
}) {
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const btn = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const id = useId();
  const listId = `${id}-list`;
  const optId = (i: number) => `${id}-o${i}`;
  const selIndex = options.findIndex((o) => o.value === value);
  const selected = options[selIndex];
  const typed = useRef({ text: '', at: 0 });
  const n = options.length;

  const show = (at: number) => {
    setActive(Math.max(0, Math.min(n - 1, at)));
    setOpen(true);
  };
  const choose = (i: number) => {
    const o = options[i];
    setOpen(false);
    if (o && o.value !== value) onChange(o.value);
  };
  // Letters typed within 0.7 s form one search; the same letter again moves to the next match.
  const typeahead = (key: string, from: number): number => {
    const now = Date.now();
    const t = typed.current;
    t.text = now - t.at < 700 ? t.text + key.toLowerCase() : key.toLowerCase();
    t.at = now;
    const same = t.text.split('').every((c) => c === t.text[0]);
    const q = same ? (t.text[0] ?? '') : t.text;
    const start = same ? from + 1 : from;
    for (let k = 0; k < n; k++) {
      const i = (start + k) % n;
      if ((options[i]?.label ?? '').toLowerCase().startsWith(q)) return i;
    }
    return -1;
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (disabled || n === 0) return;
    const printable = e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey;
    if (!open) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        show(selIndex >= 0 ? selIndex : 0);
      } else if (e.key === 'Home' || e.key === 'End') {
        e.preventDefault();
        show(e.key === 'Home' ? 0 : n - 1);
      } else if (printable) {
        const i = typeahead(e.key, selIndex);
        if (i >= 0) show(i);
      }
      return;
    }
    switch (e.key) {
      case 'ArrowDown':
        e.preventDefault();
        setActive((a) => Math.min(n - 1, a + 1));
        break;
      case 'ArrowUp':
        e.preventDefault();
        if (e.altKey) choose(active);
        else setActive((a) => Math.max(0, a - 1));
        break;
      case 'Home':
        e.preventDefault();
        setActive(0);
        break;
      case 'End':
        e.preventDefault();
        setActive(n - 1);
        break;
      case 'PageDown':
        e.preventDefault();
        setActive((a) => Math.min(n - 1, a + 8));
        break;
      case 'PageUp':
        e.preventDefault();
        setActive((a) => Math.max(0, a - 8));
        break;
      case 'Enter':
      case ' ':
        e.preventDefault();
        choose(active);
        break;
      case 'Escape':
        e.preventDefault();
        e.stopPropagation();
        setOpen(false);
        break;
      case 'Tab':
        choose(active);
        break;
      default:
        if (printable) {
          const i = typeahead(e.key, active);
          if (i >= 0) setActive(i);
        }
    }
  };

  // Keep the highlighted option in view.
  useEffect(() => {
    if (!open || active < 0) return;
    list.current?.querySelector(`[data-i="${active}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [open, active]);

  return (
    <>
      <button
        ref={btn}
        type="button"
        role="combobox"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        aria-activedescendant={open && active >= 0 ? optId(active) : undefined}
        aria-label={label}
        disabled={disabled}
        onClick={() => (open ? setOpen(false) : show(selIndex >= 0 ? selIndex : 0))}
        onKeyDown={onKeyDown}
        className={
          triggerClassName ??
          `field-trigger focus-ring inline-flex min-w-0 items-center justify-between gap-2 ${SIZES[size]} ${className}`
        }
        data-open={open || undefined}
      >
        {renderValue ? (
          renderValue(selected)
        ) : (
          <>
            <span className={`min-w-0 truncate text-left ${selected ? '' : 'text-faint'}`}>
              {selected?.label ?? placeholder}
            </span>
            <ChevronDown
              size={15}
              aria-hidden
              className={`flex-none text-muted transition-transform duration-200 ${open ? 'rotate-180' : ''}`}
            />
          </>
        )}
      </button>
      <Floating
        open={open}
        anchor={btn}
        onClose={() => setOpen(false)}
        label={label}
        minWidth={listMinWidth}
      >
        <div
          ref={list}
          id={listId}
          role="listbox"
          aria-label={label}
          className="flex flex-col gap-px"
        >
          {options.map((o, i) => {
            const isSel = i === selIndex;
            return (
              <div
                key={o.value}
                id={optId(i)}
                data-i={i}
                role="option"
                aria-selected={isSel}
                onPointerEnter={() => setActive(i)}
                onPointerDown={(e) => e.preventDefault()} // keep focus on the button
                onClick={() => {
                  choose(i);
                  btn.current?.focus();
                }}
                className={`flex min-h-9 cursor-pointer items-center gap-2.5 rounded-[10px] px-2.5 py-1.5 text-[13px] max-sm:min-h-12 max-sm:text-[15px] ${
                  i === active ? 'bg-row-hover' : ''
                } ${isSel ? 'font-semibold text-text' : 'text-text-2'}`}
              >
                <span className="flex min-w-0 flex-1 flex-col leading-[1.25]">
                  <span className="truncate">{o.label}</span>
                  {o.hint && (
                    <span className="truncate text-[11.5px] font-normal text-muted">{o.hint}</span>
                  )}
                </span>
                {isSel && <Check size={15} aria-hidden className="flex-none text-accent" />}
              </div>
            );
          })}
          {n === 0 && <div className="px-2.5 py-2 text-[12.5px] text-muted">Nothing to choose</div>}
        </div>
      </Floating>
    </>
  );
}
