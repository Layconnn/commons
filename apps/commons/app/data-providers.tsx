"use client";

import { QueryClientProvider } from "@tanstack/react-query";
import { httpBatchLink, loggerLink } from "@trpc/client";
import superjson from "superjson";
import { useMemo, useState, type ReactNode } from "react";

import { trpc } from "@/lib/trpc/api-client";
import { csrfFetch } from "@/lib/trpc/csrf";
import { createQueryClient } from "@/lib/trpc/query-client";

export function DataProviders({ children }: { children: ReactNode }) {
  const [queryClient] = useState(() => createQueryClient());
  const trpcClient = useMemo(
    () =>
      trpc.createClient({
        links: [
          // Writes each request's input to the console, a password included, so
          // it is for development only.
          loggerLink({ enabled: () => process.env.NODE_ENV === "development" }),
          httpBatchLink({
            url: "/api/trpc",
            transformer: superjson,
            // Changes carry this tab's CSRF token.
            fetch: (input, init) => csrfFetch(input, init as RequestInit),
          }),
        ],
      }),
    [],
  );

  return (
    <trpc.Provider client={trpcClient} queryClient={queryClient}>
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    </trpc.Provider>
  );
}
