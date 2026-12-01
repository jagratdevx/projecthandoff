import { useCallback, useEffect, useRef, useState } from "react";
import type { Dispatch, SetStateAction } from "react";

/**
 * A small JSON-backed localStorage state hook.
 *
 * Writes happen synchronously (so progress survives an immediate navigation),
 * reads are guarded so blocked or full storage never breaks the page, and the
 * value re-reads whenever the key changes — for example when the signed-in
 * user or selected team changes.
 */
export function useLocalStorage<T>(key: string, initialValue: T): [T, Dispatch<SetStateAction<T>>] {
  const initialRef = useRef(initialValue);
  const keyRef = useRef(key);

  const read = useCallback((): T => {
    try {
      const raw = window.localStorage.getItem(key);
      return raw === null ? initialRef.current : (JSON.parse(raw) as T);
    } catch {
      return initialRef.current;
    }
  }, [key]);

  const [value, setValue] = useState<T>(read);
  const valueRef = useRef(value);

  useEffect(() => {
    if (keyRef.current === key) return;
    keyRef.current = key;
    const next = read();
    valueRef.current = next;
    setValue(next);
  }, [key, read]);

  const set = useCallback<Dispatch<SetStateAction<T>>>(
    (next) => {
      const resolved = typeof next === "function" ? (next as (current: T) => T)(valueRef.current) : next;
      valueRef.current = resolved;
      try {
        window.localStorage.setItem(key, JSON.stringify(resolved));
      } catch {
        // Storage may be unavailable (private mode, quota); the page still works.
      }
      setValue(resolved);
    },
    [key],
  );

  return [value, set];
}
