'use client';

import { useEffect, useRef, useState, type InputHTMLAttributes } from 'react';
import { TextInput } from '@startova/ui';

/** A filter whose text is kept in the address. What is typed shows at once; the address follows a moment later. */
export function FilterText({ value, onChange, ...props }: Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange'> & { value: string; onChange: (text: string) => void }) {
  const [text, setText] = useState(value);
  const sent = useRef(value);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  // Changed from outside: Back, a link, or a reset.
  useEffect(() => {
    if (value === sent.current) return;
    sent.current = value;
    clearTimeout(timer.current);
    setText(value);
  }, [value]);
  useEffect(() => () => clearTimeout(timer.current), []);
  return (
    <TextInput type="search" maxLength={60} {...props} value={text} onChange={(e) => {
      const next = e.target.value;
      setText(next);
      clearTimeout(timer.current);
      timer.current = setTimeout(() => { sent.current = next; onChange(next); }, 200);
    }} />
  );
}
