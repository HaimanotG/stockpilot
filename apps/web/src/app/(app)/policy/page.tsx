import { SectionLabel } from '@/components/ui';
import { PolicyConsole } from './policy-console';

export const dynamic = 'force-dynamic';

export default function PolicyPage() {
  return (
    <div className="space-y-4">
      <div>
        <SectionLabel>Autonomy</SectionLabel>
        <h2 className="mt-1 text-lg font-medium tracking-[-0.02em] text-paper">
          The limits the agent cannot argue with
        </h2>
        <p className="mt-1 max-w-2xl text-xs leading-relaxed text-muted">
          The model never decides what it may do. Pick a level, set the caps, and watch every open
          order get evaluated. Level 3 can send inside policy with a 15-minute hold you can cancel.
          Payments, new suppliers, term changes and deletes are blocked at every level.
        </p>
      </div>
      <PolicyConsole />
    </div>
  );
}
