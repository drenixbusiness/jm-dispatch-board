/**
 * Toasts: a small stack in the bottom-right corner (full width on phones). Errors stay longer and
 * are announced as alerts; the rest politely. Hovering a toast keeps it open. No library: this
 * runs on every page, so it is part of the first download.
 */
import { AlertTriangle, CheckCircle2, Info, X } from 'lucide-react';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';

type Tone = 'info' | 'ok' | 'warn' | 'error';
interface Item {
  id: number;
  title: string;
  description?: string;
  tone: Tone;
}

const Ctx = createContext<(t: Omit<Item, 'id'>) => void>(() => undefined);

let seq = 0;

function ToastItem({ t, onClose }: { t: Item; onClose: () => void }) {
  const [hover, setHover] = useState(false);
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    if (hover) return;
    const timer = setTimeout(() => close.current(), t.tone === 'error' ? 8000 : 5000);
    return () => clearTimeout(timer);
  }, [hover, t.tone]);
  const icon =
    t.tone === 'ok' ? (
      <CheckCircle2 size={16} className="text-ok" />
    ) : t.tone === 'info' ? (
      <Info size={16} className="text-accent" />
    ) : (
      <AlertTriangle size={16} className={t.tone === 'error' ? 'text-danger' : 'text-warn'} />
    );
  return (
    <div
      role={t.tone === 'error' ? 'alert' : 'status'}
      className="glass-float toast-in pointer-events-auto relative flex w-[min(340px,calc(100vw-32px))] items-start gap-2.5 !rounded-[16px] p-3 pr-10"
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
    >
      <span className="mt-px flex-none" aria-hidden>
        {icon}
      </span>
      <div className="min-w-0">
        <div className="font-medium text-text">{t.title}</div>
        {t.description && (
          <div className="mt-0.5 break-words text-muted [overflow-wrap:anywhere]">
            {t.description}
          </div>
        )}
      </div>
      <button
        onClick={onClose}
        className="focus-ring absolute right-1.5 top-1.5 grid size-7 place-items-center rounded-full text-muted hover:bg-row-hover"
        aria-label="Close"
      >
        <X size={14} />
      </button>
    </div>
  );
}

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<Item[]>([]);
  const push = useCallback((t: Omit<Item, 'id'>) => {
    const id = ++seq;
    setItems((xs) => [...xs.slice(-3), { ...t, id }]);
  }, []);
  return (
    <Ctx.Provider value={push}>
      {children}
      <section
        aria-label="Notifications"
        className="pointer-events-none fixed bottom-[max(16px,env(safe-area-inset-bottom))] right-4 z-[60] flex flex-col items-end gap-2"
      >
        {items.map((t) => (
          <ToastItem
            key={t.id}
            t={t}
            onClose={() => setItems((xs) => xs.filter((x) => x.id !== t.id))}
          />
        ))}
      </section>
    </Ctx.Provider>
  );
}

export const useToast = () => useContext(Ctx);
