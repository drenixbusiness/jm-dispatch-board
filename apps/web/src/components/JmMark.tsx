import { useState } from 'react';

/**
 * The JM logo from the design (assets/jm-mark.png), served from apps/web/public/jm-mark.png.
 * Until that file is added, a text mark in the same size and color stands in.
 */
export function JmMark({ height = 22 }: { height?: number }) {
  const [failed, setFailed] = useState(false);
  if (!failed)
    return (
      <img
        src="/jm-mark.png"
        alt="JM"
        style={{ height, width: 'auto', display: 'block' }}
        onError={() => setFailed(true)}
      />
    );
  return (
    <span
      aria-label="JM"
      className="grid place-items-center rounded-[5px] bg-[#02836f] px-1.5 font-bold italic tracking-tight text-white"
      style={{ height, fontSize: Math.round(height * 0.55) }}
    >
      JM
    </span>
  );
}
