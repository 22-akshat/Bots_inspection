import './globals.css';
import Nav from '@/components/Nav';

export const metadata = {
  title: 'Bot Fleet Check',
  description: 'Compare bot_details imports against baseline 1.0 and see what changed.',
};

export default function RootLayout({ children }) {
  return (
    <html lang="en">
      <body>
        <div className="wrap">
          <Nav />
          {children}
        </div>
      </body>
    </html>
  );
}
