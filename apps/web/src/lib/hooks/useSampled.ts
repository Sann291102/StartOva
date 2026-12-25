import { useEffect, useRef, useState } from 'react';

/** The value, renewed at most every `ms`: prices arrive several times a second, and a picture of thousands of stocks need not be drawn as often. */
export function useSampled<T>(value: T, ms: number): T {
  const latest = useRef(value);
  const [shown, setShown] = useState(value);
  useEffect(() => { latest.current = value; });
  useEffect(() => {
    const timer = setInterval(() => setShown(latest.current), ms);
    return () => clearInterval(timer);
  }, [ms]);
  return shown;
}
