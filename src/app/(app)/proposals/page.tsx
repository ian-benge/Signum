import { ProposalsWorkspace } from "@/components/proposals/ProposalsWorkspace";
import { PageHeader } from "@/components/ui/PageHeader";
import { StatePanel } from "@/components/ui/StatePanel";
import { isDemoAuthEnabled } from "@/lib/auth/demo";
import { fixtureProposals } from "@/lib/fixtures/proposals";

export const metadata = {
  title: "Proposals",
};

export default function ProposalsPage() {
  const demoMode = isDemoAuthEnabled();

  return (
    <div className="min-w-0 space-y-3">
      <PageHeader
        title="Proposals"
        description="Request a coverage or threshold change. An admin reviews each request before any changes are made."
      />
      {demoMode ? (
        <ProposalsWorkspace initialProposals={fixtureProposals} />
      ) : (
        <StatePanel
          kind="unavailable"
          title="Proposal workflow unavailable"
          description="A live proposal repository is not connected in this environment. Demo requests and review decisions are hidden outside demo mode."
        />
      )}
    </div>
  );
}
