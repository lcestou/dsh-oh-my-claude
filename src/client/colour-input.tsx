// A native colour field that saves once per pick.
import { useEffect, useRef, useState } from "react";
import type { CSSProperties } from "react";

/**
 * `onPick` gets the colour as a number when the system picker closes, or the field is left. React's
 * `onChange` runs on every step of a drag, so the steps only move the field itself: each save is a
 * request every open tab answers with a read, and two sent side by side can land in either order.
 */
export function ColourInput({
  value,
  label,
  title,
  style,
  onPick,
  ...hook
}: {
  value: string;
  label: string;
  title?: string;
  style?: CSSProperties;
  onPick: (colour: number) => void;
  /** The `data-omc-*` attribute checks find the field by. */
  [hook: `data-omc-${string}`]: string;
}) {
  const field = useRef<HTMLInputElement>(null);
  const [dragged, setDragged] = useState<string | null>(null);
  const pick = useRef(onPick);

  useEffect(() => {
    pick.current = onPick;
  }, [onPick]);

  useEffect(() => {
    const el = field.current;

    /** The browser's own `change`, which React does not hand on: the pick is made. */
    const picked = () => {
      if (el) {
        pick.current(Number.parseInt(el.value.slice(1), 16));
        setDragged(null);
      }
    };

    el?.addEventListener("change", picked);

    return () => el?.removeEventListener("change", picked);
  }, []);

  return (
    <input
      {...hook}
      ref={field}
      type="color"
      aria-label={label}
      title={title}
      style={style}
      value={dragged ?? value}
      onChange={(e) => setDragged(e.target.value)}
    />
  );
}
