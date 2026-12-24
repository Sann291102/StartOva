import type { ReactNode } from 'react';
import { Frame } from '@/console/Frame';

export default function ConsoleLayout({ children }: { children: ReactNode }) {
  return <Frame>{children}</Frame>;
}
