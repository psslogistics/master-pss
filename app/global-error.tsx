"use client";
import { ErrorScreen } from "@/components/errors/error-screen";
import { useErrorReference } from "@/hooks/use-error-reference";

export default function GlobalError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  const reference = useErrorReference(error, "global");
  return <html lang="en"><body style={{ margin: 0 }}><ErrorScreen statusCode={500} retry={reset} requestId={reference} /></body></html>;
}
