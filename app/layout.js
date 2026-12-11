import './globals.css';
import { BaselineProvider } from '@/components/BaselineContext';
import Nav from '@/components/Nav';

export const metadata = {
  title: 'Bot Fleet Check',
  description: 'Compare bot_details imports against defined fleet baselines and inspect compliance.',
};

export default function RootLayout({ children }) {
  return (
    <html lang="en">
      <body>
        <BaselineProvider>
          <div className="app-shell">
            <Nav />
            <main className="app-main">
              <div className="wrap">{children}</div>
            </main>
          </div>
        </BaselineProvider>
      </body>
    </html>
  );
}
