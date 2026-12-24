import '@startova/ui/styles.css';
import './globals.css';

export const metadata = {
  title: { default: 'StartOva console', template: '%s, StartOva console' },
  description: 'For the operators of StartOva.',
  // Never indexed — an internal operator console has no reason to appear in
  // search results, and accidentally leaking its existence is a cost with no
  // corresponding benefit.
  robots: { index: false, follow: false },
};

// Same no-FOUC pattern as apps/web's root layout, dark-first default.
const THEME_INIT_SCRIPT = `(function(){try{var t=localStorage.getItem('startova-admin-theme')||'dark';document.documentElement.setAttribute('data-theme',t);}catch(e){}})();`;

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" data-theme="dark" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT }} />
      </head>
      <body>{children}</body>
    </html>
  );
}
