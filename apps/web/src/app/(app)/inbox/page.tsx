import { SectionLabel } from '@/components/ui';
import { InboxSimulator } from './inbox-simulator';

export const dynamic = 'force-dynamic';

export default function InboxPage() {
  return (
    <div className="space-y-4">
      <div>
        <SectionLabel>Inbound triage</SectionLabel>
        <h2 className="mt-1 text-lg font-medium tracking-[-0.02em] text-paper">
          What happens when a supplier replies
        </h2>
        <p className="mt-1 max-w-2xl text-xs leading-relaxed text-muted">
          A confirmation, a partial shipment, a delay, a price change, an out-of-stock note, a
          substitute offer, a question — or an injected instruction. Classify it, apply what is safe,
          and route everything else to a human.
        </p>
      </div>
      <InboxSimulator />
    </div>
  );
}
