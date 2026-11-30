import handler from '@tanstack/react-start/server-entry'
import { cachedFetch, pageVersion } from './server/edge-cache.ts'
import { consumeHouses } from './server/ingest/blizzard.ts'
import { runScheduled } from './server/ingest/jobs.ts'
import { ingestTrigger } from './server/ingest/trigger.ts'
import { withSecurityHeaders } from './server/security-headers.ts'
import { wwwRedirect } from './server/www-redirect.ts'

export default {
  fetch: async (request, env, ctx) =>
    withSecurityHeaders(
      wwwRedirect(request) ??
        (await ingestTrigger(request, env, ctx)) ??
        (await cachedFetch(
          request,
          ctx,
          (canonical) => handler.fetch(canonical),
          () => pageVersion(env.DB, env.CF_VERSION_METADATA.id),
        )),
    ),
  // awaited, not waitUntil: a rejection then marks the cron run as failed in the dashboard
  scheduled: async (controller, env) => {
    await runScheduled(controller, env)
  },
  queue: async (batch, env) => {
    await consumeHouses(batch, env)
  },
} satisfies ExportedHandler<Env>
