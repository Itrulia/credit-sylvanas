import { createFileRoute, notFound } from '@tanstack/react-router'
import { isRegion } from '#/config/regions'

export const Route = createFileRoute('/$region')({
  ssr: true,
  // beforeLoad runs before every child loader, so a 404 wins before any data work
  beforeLoad: ({ params }) => {
    if (!isRegion(params.region)) {
      throw notFound({ data: { kind: 'region', value: params.region } })
    }
    return { region: params.region }
  },
})
