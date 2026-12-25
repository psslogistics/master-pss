"use client";
import { ErrorScreen } from "@/components/errors/error-screen";
import { useErrorReference } from "@/hooks/use-error-reference";

export default function Error({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return <ErrorScreen statusCode={500} requestId={useErrorReference(error, "route")} retry={reset} />;
}
