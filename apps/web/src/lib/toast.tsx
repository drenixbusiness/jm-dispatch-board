import * as Toast from '@radix-ui/react-toast';
import { createContext, useCallback, useContext, useState, type ReactNode } from 'react';
import { AlertTriangle, CheckCircle2, Info, X } from 'lucide-react';

type Tone = 'info' | 'ok' | 'warn' | 'error';
interface Item {
  id: number;
  title: string;
  description?: string;
  tone: Tone;
}

const Ctx = createContext<(t: Omit<Item, 'id'>) => void>(() => undefined);

let seq = 0;

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<Item[]>([]);
  const push = useCallback((t: Omit<Item, 'id'>) => {
    const id = ++seq;
    setItems((xs) => [...xs.slice(-3), { ...t, id }]);
  }, []);
  const icon = (tone: Tone) =>
    tone === 'ok' ? (
      <CheckCircle2 size={16} className="text-ok" />
    ) : tone === 'info' ? (
      <Info size={16} className="text-accent" />
    ) : (
      <AlertTriangle size={16} className={tone === 'error' ? 'text-danger' : 'text-warn'} />
    );
  return (
    <Ctx.Provider value={push}>
      <Toast.Provider swipeDirection="right" duration={5000}>
        {children}
        {items.map((t) => (
          <Toast.Root
            key={t.id}
            className="panel flex items-start gap-2 p-3 pr-8 relative w-[340px]"
            onOpenChange={(open) => !open && setItems((xs) => xs.filter((x) => x.id !== t.id))}
          >
            {icon(t.tone)}
            <div>
              <Toast.Title className="font-medium text-text">{t.title}</Toast.Title>
              {t.description && (
                <Toast.Description className="text-muted mt-0.5">{t.description}</Toast.Description>
              )}
            </div>
            <Toast.Close
              className="absolute right-2 top-2 text-muted focus-ring rounded"
              aria-label="Close"
            >
              <X size={14} />
            </Toast.Close>
          </Toast.Root>
        ))}
        <Toast.Viewport className="fixed bottom-4 right-4 z-50 flex flex-col gap-2 outline-none" />
      </Toast.Provider>
    </Ctx.Provider>
  );
}

export const useToast = () => useContext(Ctx);
