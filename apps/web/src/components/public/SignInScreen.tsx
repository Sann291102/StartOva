'use client';

import { useEffect, useState } from 'react';
import { AUTH_COPY, type AuthMode } from '@/lib/auth-mode';
import { SessionRedirect } from '@/components/landing/SessionRedirect';
import { PublicFrame } from './PublicFrame';
import { FanPicture } from './SamplePictures';
import type { FanShape } from './sample-market';
import { SignInPanel } from './SignInPanel';

const SHAPE: FanShape = { width: 820, height: 760, from: 56, to: 640, bar: 716, top: 40, bottom: 720, steps: 22, power: 1.6, amp: 1.2 };

/** /login and /signup: the sample market on the left, the panel on the right. */
export function SignInScreen({ mode: first }: { mode: AuthMode }) {
  const [mode, setMode] = useState(first);
  const [passwordChanged, setPasswordChanged] = useState(false);
  useEffect(() => setPasswordChanged(new URLSearchParams(window.location.search).has('reset')), []);
  // Only the address changes: what was typed stays, and so does the page the person was on their way to.
  const change = (next: AuthMode) => {
    setMode(next);
    window.history.replaceState(null, '', (next === 'signup' ? '/signup' : '/login') + window.location.search);
  };
  return (
    <PublicFrame className="flex">
      <SessionRedirect />
      <div className="flex min-h-[760px] w-full flex-wrap">
        <div className="stage flex min-w-0 flex-[1.35_1_560px] flex-col justify-center max-[760px]:hidden">
          <FanPicture shape={SHAPE} count={30} live />
          <p className="px-6 pb-4 text-[12px] text-muted">Sample data. Every line is one F&amp;O stock. Point at one to name it.</p>
        </div>
        <div className="grid min-w-0 flex-[1_1_360px] place-items-center px-6 py-10">
          <div className="w-full max-w-[400px]">
            <h1 className="text-[28px] font-bold leading-9 tracking-[-.015em]">{AUTH_COPY[mode].heading}</h1>
            <p className="pb-6 pt-1.5 text-[15px] leading-[23px] text-muted">{AUTH_COPY[mode].sub}</p>
            {passwordChanged && <p role="status" className="pb-4 text-up-text">Your password is changed. Sign in with the new one.</p>}
            <SignInPanel mode={mode} onModeChange={change} />
          </div>
        </div>
      </div>
    </PublicFrame>
  );
}
