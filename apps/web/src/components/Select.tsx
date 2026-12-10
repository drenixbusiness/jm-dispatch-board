/**
 * Dropdown in the Glass style (instead of the browser's own list). Keyboard as a native select:
 * Up/Down/Enter/Space open it, arrows, Home/End and Page Up/Down move, Enter/Space/Tab choose,
 * Esc closes, typing letters jumps to the first matching option. Focus stays on the button and
 * the list follows with aria-activedescendant. On phones the list is a bottom sheet.
 *
 * `searchable` (long lists such as driver names): a search box at the top of the list filters
 * the options as you type; typing on the closed button opens the list with those letters. Only
 * the first LIST_CAP matches are drawn, so a long list opens at once on a slow phone.
 */
import { Check, ChevronDown, Search } from 'lucide-react';
import {
  memo,
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { useMedia } from '../lib/media';
import { Floating, SHEET } from './Floating';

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

/** Matches drawn at most in a searchable list (the rest: "type to narrow down"). */
export const LIST_CAP = 150;

/** One option row. Memoized: moving the highlight redraws two rows, not the whole list. */
const OptionRow = memo(function OptionRow({
  id,
  index,
  option,
  active,
  selected,
  onHover,
  onPick,
}: {
  id: string;
  index: number;
  option: SelectOption;
  active: boolean;
  selected: boolean;
  onHover: (i: number) => void;
  onPick: (i: number) => void;
}) {
  return (
    <div
      id={id}
      data-i={index}
      role="option"
      aria-selected={selected}
      onPointerEnter={() => onHover(index)}
      onPointerDown={(e) => e.preventDefault()} // keep focus on the button or the search box
      onClick={() => onPick(index)}
      className={`flex min-h-9 cursor-pointer items-center gap-2.5 rounded-[10px] px-2.5 py-1.5 text-[13px] max-sm:min-h-12 max-sm:text-[15px] ${
        active ? 'bg-row-hover' : ''
      } ${selected ? 'font-semibold text-text' : 'text-text-2'}`}
    >
      <span className="flex min-w-0 flex-1 flex-col leading-[1.25]">
        <span className="truncate">{option.label}</span>
        {option.hint && (
          <span className="truncate text-[11.5px] font-normal text-muted">{option.hint}</span>
        )}
      </span>
      {selected && <Check size={15} aria-hidden className="flex-none text-accent" />}
    </div>
  );
});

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
  searchable = false,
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
  /** A search box above the options (long lists). */
  searchable?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const [query, setQuery] = useState('');
  const btn = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const sheet = useMedia(SHEET);
  const id = useId();
  const listId = `${id}-list`;
  const optId = (i: number) => `${id}-o${i}`;
  const selected = options.find((o) => o.value === value);
  const typed = useRef({ text: '', at: 0 });

  // The options drawn: all of them, or the matches of the search (at most LIST_CAP).
  const q = searchable ? query.trim().toLowerCase() : '';
  const matches = useMemo(
    () => (q ? options.filter((o) => o.label.toLowerCase().includes(q)) : options),
    [options, q],
  );
  const shown = searchable ? matches.slice(0, LIST_CAP) : matches;
  const more = matches.length - shown.length;
  const n = shown.length;
  const selIndex = shown.findIndex((o) => o.value === value);

  const show = (at: number, text = '') => {
    setQuery(text);
    setActive(Math.max(0, Math.min(n - 1, at)));
    setOpen(true);
  };
  const close = () => {
    setOpen(false);
    setQuery('');
  };
  const choose = (i: number) => {
    const o = shown[i];
    close();
    if (o && o.value !== value) onChange(o.value);
  };
  const chooseRef = useRef(choose);
  chooseRef.current = choose;
  const onHover = useCallback((i: number) => setActive(i), []);
  const onPick = useCallback((i: number) => {
    chooseRef.current(i);
    btn.current?.focus();
  }, []);

  // Letters typed within 0.7 s form one search; the same letter again moves to the next match.
  const typeahead = (key: string, from: number): number => {
    const now = Date.now();
    const t = typed.current;
    t.text = now - t.at < 700 ? t.text + key.toLowerCase() : key.toLowerCase();
    t.at = now;
    const same = t.text.split('').every((c) => c === t.text[0]);
    const s = same ? (t.text[0] ?? '') : t.text;
    const start = same ? from + 1 : from;
    for (let k = 0; k < n; k++) {
      const i = (start + k) % n;
      if ((shown[i]?.label ?? '').toLowerCase().startsWith(s)) return i;
    }
    return -1;
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (disabled || options.length === 0) return;
    const printable = e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey;
    // In the search box, Space, Home and End edit the text.
    const inSearch = e.target === search.current;
    if (!open) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        show(selIndex >= 0 ? selIndex : 0);
      } else if (e.key === 'Home' || e.key === 'End') {
        e.preventDefault();
        show(e.key === 'Home' ? 0 : n - 1);
      } else if (printable && searchable) {
        e.preventDefault();
        show(0, e.key);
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
      case 'End':
        if (inSearch) break;
        e.preventDefault();
        setActive(e.key === 'Home' ? 0 : n - 1);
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
        e.preventDefault();
        choose(active);
        if (inSearch) btn.current?.focus();
        break;
      case ' ':
        if (inSearch) break;
        e.preventDefault();
        choose(active);
        break;
      case 'Escape':
        e.preventDefault();
        e.stopPropagation();
        close();
        if (inSearch) btn.current?.focus();
        break;
      case 'Tab':
        choose(active);
        // Back on the button first, so Tab goes on to the next field.
        if (inSearch) btn.current?.focus();
        break;
      default:
        if (printable && searchable && !inSearch) {
          // Focus is still on the button (phone sheet): the letters go to the search box.
          e.preventDefault();
          setQuery((t) => t + e.key);
          setActive(0);
          search.current?.focus();
        } else if (printable && !searchable) {
          const i = typeahead(e.key, active);
          if (i >= 0) setActive(i);
        }
    }
  };

  // The search box takes the keys while the list is open (not on phones: no keyboard pop-up).
  // Again on the next frame: the panel stays hidden (cannot take focus) until it has its place.
  useEffect(() => {
    if (!open || !searchable || sheet) return;
    search.current?.focus();
    const t = requestAnimationFrame(() => search.current?.focus());
    return () => cancelAnimationFrame(t);
  }, [open, searchable, sheet]);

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
        aria-activedescendant={open && active >= 0 && active < n ? optId(active) : undefined}
        aria-label={label}
        disabled={disabled}
        onClick={() => (open ? close() : show(selIndex >= 0 ? selIndex : 0))}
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
        onClose={close}
        label={label}
        minWidth={listMinWidth}
        maxHeight={searchable ? 360 : 320}
      >
        {searchable && (
          <label className="sticky top-0 z-10 -mx-1 -mt-1 mb-1 flex items-center gap-2 border-b border-[var(--line)] bg-[var(--sticky-solid)] px-3.5 py-2 max-sm:mx-0 max-sm:mt-0 max-sm:rounded-[12px] max-sm:border max-sm:py-2.5">
            <Search size={14} aria-hidden className="flex-none text-muted" />
            <input
              ref={search}
              type="search"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setActive(0);
              }}
              onKeyDown={onKeyDown}
              placeholder="Type a name…"
              aria-label={`Search ${label}`}
              aria-controls={listId}
              aria-activedescendant={active >= 0 && active < n ? optId(active) : undefined}
              autoComplete="off"
              spellCheck={false}
              className="min-w-0 flex-1 bg-transparent text-[13px] outline-none placeholder:text-faint max-sm:text-[16px]"
            />
          </label>
        )}
        <div
          ref={list}
          id={listId}
          role="listbox"
          aria-label={label}
          className="flex flex-col gap-px"
        >
          {shown.map((o, i) => (
            <OptionRow
              key={o.value}
              id={optId(i)}
              index={i}
              option={o}
              active={i === active}
              selected={o.value === value}
              onHover={onHover}
              onPick={onPick}
            />
          ))}
          {n === 0 && (
            <div className="px-2.5 py-2 text-[12.5px] text-muted">
              {q ? 'No match' : 'Nothing to choose'}
            </div>
          )}
          {more > 0 && (
            <div className="px-2.5 py-2 text-[12px] text-muted">
              {more} more: type to narrow down
            </div>
          )}
        </div>
      </Floating>
    </>
  );
}
