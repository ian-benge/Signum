import { Suspense } from "react";
import { LoadingScreen } from "@/components/ui/AccessFrame";
import { isDemoAuthEnabled } from "@/lib/auth/demo";
import { canCreateServerClient } from "@/lib/supabase/server";
import LoginClient from "./LoginClient";

export const metadata = {
  title: "Sign in",
  description: "Invite-only access to Signum.",
};

export default function LoginRoute() {
  const demoAvailable = isDemoAuthEnabled();

  return (
    <Suspense fallback={<LoadingScreen label="Preparing secure sign-in" />}>
      <LoginClient
        demoAvailable={demoAvailable}
        passwordAvailable={canCreateServerClient()}
      />
    </Suspense>
  );
}
