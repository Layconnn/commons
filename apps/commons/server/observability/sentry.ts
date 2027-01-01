import * as Sentry from "@sentry/node";

import { redactReport } from "../enterprise/redact";
import { env } from "../env";

let initialized = false;

export function initSentry(): void {
  if (initialized || !env.SENTRY_DSN) {
    return;
  }

  Sentry.init({
    dsn: env.SENTRY_DSN,
    environment: env.NODE_ENV,
    tracesSampleRate: env.NODE_ENV === "production" ? 0.1 : 1.0,
    // No report carries an API or SCIM token (H7 NFR-3).
    beforeSend: (event) => redactReport(event),
    beforeSendTransaction: (event) => redactReport(event),
  });

  initialized = true;
}

export function captureError(error: unknown, context?: Record<string, unknown>): void {
  if (!env.SENTRY_DSN) {
    return;
  }

  Sentry.captureException(error, {
    extra: context,
  });
}
