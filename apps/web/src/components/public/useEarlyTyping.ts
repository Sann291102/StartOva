import { useLayoutEffect, useRef, useState } from 'react';

/**
 * Keeps what was typed, or filled in by the browser, before the page was ready. On
 * a slow phone the form can be seen and used seconds before its code runs, and the
 * first change after that would empty the other fields.
 *
 * Fields are marked with `data-field`, on purpose not with `name`: a form that is
 * sent before the page is ready would put named fields, the password too, into the
 * address. `ready` is false until then, for the button.
 */
export function useEarlyTyping<K extends string>(take: (typed: Partial<Record<K, string>>) => void) {
  const form = useRef<HTMLFormElement>(null);
  const [ready, setReady] = useState(false);
  const taker = useRef(take);
  useLayoutEffect(() => {
    const fields = Array.from(form.current?.querySelectorAll<HTMLInputElement>('input[data-field]') ?? []).filter((i) => i.value);
    if (fields.length) taker.current(Object.fromEntries(fields.map((i) => [i.dataset.field, i.value])) as Partial<Record<K, string>>);
    setReady(true);
  }, []);
  return { form, ready };
}
