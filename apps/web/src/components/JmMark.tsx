import { useState } from 'react';

/** Logo file: apps/web/public/jm-mark.png, 160 x 66 (2.5x of the 26 px shown); full size in docs/brand. */
const RATIO = 160 / 66;

/**
 * The JM logo from the design. Width and height are set so the page does not move while it
 * loads. If the file is missing, a text mark in the same size and color stands in.
 */
export function JmMark({ height = 22 }: { height?: number }) {
  const [failed, setFailed] = useState(false);
  const width = Math.round(height * RATIO);
  if (!failed)
    return (
      <img
        src="/jm-mark.png"
        alt="JM"
        width={width}
        height={height}
        style={{ height, width, display: 'block' }}
        decoding="async"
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
