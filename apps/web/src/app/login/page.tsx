import { Suspense } from 'react';
import Link from 'next/link';
import { LoginForm } from './login-form';
import { Icon, Logo } from '@/components/icons';

export const metadata = {
  title: 'Sign in — StockPilot',
};

const SIGNALS = [
  { label: 'Forecast', value: '500 SKUs · 90 days', tone: 'text-signal' },
  { label: 'Draft purchase orders', value: '10 suppliers grouped', tone: 'text-info' },
  { label: 'Human approval', value: 'nothing sent without you', tone: 'text-paper' },
];

export default function LoginPage() {
  return (
    <main className="relative z-10 grid min-h-screen lg:grid-cols-[1.1fr_0.9fr]">
      <section className="relative hidden flex-col justify-between overflow-hidden border-r border-line-soft p-12 lg:flex">
        <div
          className="pointer-events-none absolute inset-0 opacity-[0.5]"
          style={{
            backgroundImage:
              'linear-gradient(to right, #15181a 1px, transparent 1px), linear-gradient(to bottom, #15181a 1px, transparent 1px)',
            backgroundSize: '72px 72px',
            maskImage: 'radial-gradient(ellipse at 30% 30%, black 10%, transparent 75%)',
          }}
        />

        <div className="relative flex items-center gap-3">
          <Logo className="h-8 w-8" />
          <div>
            <div className="text-sm font-semibold tracking-tight text-paper">StockPilot</div>
            <div className="label">Autonomous procurement</div>
          </div>
        </div>

        <div className="relative max-w-xl">
          <div className="mb-6 inline-flex items-center gap-2 rounded-full border border-signal/25 bg-signal/[0.06] px-3 py-1">
            <span className="agent-dot h-1.5 w-1.5 rounded-full bg-signal text-signal" />
            <span className="font-mono text-[10px] uppercase tracking-[0.16em] text-signal">
              Agent on duty · last sweep 07:00
            </span>
          </div>

          <h1 className="text-[44px] leading-[1.04] font-medium tracking-[-0.035em] text-paper">
            The inventory manager that never stops{' '}
            <span className="font-serif italic font-normal text-signal">counting.</span>
          </h1>

          <p className="mt-6 max-w-md text-[15px] leading-relaxed text-muted">
            StockPilot watches every SKU, forecasts demand from your own sales history, and drafts
            the purchase orders and supplier emails before a shelf runs empty. You keep the final
            say.
          </p>

          <div className="mt-10 grid grid-cols-3 gap-4 border-t border-line-soft pt-6">
            {SIGNALS.map((signal) => (
              <div key={signal.label}>
                <div className="label">{signal.label}</div>
                <div className={`mt-2 text-[13px] font-medium ${signal.tone}`}>{signal.value}</div>
              </div>
            ))}
          </div>
        </div>

        <div className="relative flex items-center gap-6 text-[11px] text-faint">
          <span className="inline-flex items-center gap-1.5">
            <Icon name="shield" className="h-3.5 w-3.5" /> Deterministic math
          </span>
          <span className="inline-flex items-center gap-1.5">
            <Icon name="brain" className="h-3.5 w-3.5" /> Gemini for judgement
          </span>
          <span className="inline-flex items-center gap-1.5">
            <Icon name="mail" className="h-3.5 w-3.5" /> Gmail · Calendar · Sheets
          </span>
        </div>
      </section>

      <section className="flex flex-col justify-center px-6 py-14 sm:px-12">
        <div className="mx-auto w-full max-w-sm">
          <div className="mb-10 flex items-center gap-3 lg:hidden">
            <Logo className="h-8 w-8" />
            <span className="text-sm font-semibold text-paper">StockPilot</span>
          </div>

          <div className="label mb-2">Northwind Mart workspace</div>
          <h2 className="text-2xl font-medium tracking-[-0.02em] text-paper">Sign in to the console</h2>
          <p className="mt-2 text-sm text-muted">
            Approve purchase orders, review the agent&apos;s work, and watch the shop floor.
          </p>

          <Suspense fallback={<div className="mt-8 h-64 rounded-xl border border-line-soft" />}>
            <LoginForm />
          </Suspense>

          <div className="mt-8 rounded-xl border border-line-soft bg-white/[0.015] p-4">
            <div className="label mb-2">Demo credentials</div>
            <div className="space-y-1 font-mono text-xs text-muted">
              <div>
                <span className="text-faint">email</span> owner@northwindmart.com
              </div>
              <div>
                <span className="text-faint">pass </span> demo1234
              </div>
            </div>
          </div>

          <p className="mt-8 text-center text-[11px] leading-relaxed text-faint">
            By signing in you are entering a demo environment seeded with 500 SKUs and 90 days of
            synthetic sales.{' '}
            <Link href="https://brain3.ai" className="text-muted underline-offset-2 hover:underline">
              Built for brain3.ai
            </Link>
          </p>
        </div>
      </section>
    </main>
  );
}
