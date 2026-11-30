import { createFileRoute, redirect } from '@tanstack/react-router'
import { legacyHref } from '#/lib/house'

// pre-house URL: 301 to the house in ?realm&faction, else to the chooser
export const Route = createFileRoute('/$region/items/$itemId')({
  beforeLoad: ({ context, location, params }) => {
    throw redirect({
      href: legacyHref(
        context.region,
        `items/${params.itemId}`,
        location.searchStr,
      ),
      statusCode: 301,
    })
  },
})
