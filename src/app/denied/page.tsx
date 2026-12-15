import { EdgeActionLink, StateScreen } from "@/components/ui/AccessFrame";

export const metadata = {
  title: "Access denied",
  description:
    "This account does not have access to the requested Signum resource.",
};

export default function DeniedPage() {
  return (
    <StateScreen
      code="403"
      eyebrow="Authorization"
      title="Access denied"
      description="Your account doesn’t have access to this view. Ask a desk administrator if your role needs to change."
      actions={
        <>
          <EdgeActionLink href="/dashboard" variant="primary">
            Return to Market Overview
          </EdgeActionLink>
          <EdgeActionLink href="/archive">Open Research Archive</EdgeActionLink>
        </>
      }
    />
  );
}
