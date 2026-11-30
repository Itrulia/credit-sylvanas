import { createFileRoute, redirect } from '@tanstack/react-router'
import { HouseChooser } from '#/components/house-chooser'
import { regionLabel } from '#/config/regions'
import { legacyHref } from '#/lib/house'
import { chooserSearch } from '#/lib/search'
import { pageHead } from '#/lib/seo'
import { m } from '#/paraglide/messages.js'

export const Route = createFileRoute('/$region/')({
  ssr: true,
  validateSearch: chooserSearch,
  beforeLoad: ({ context, location, search }) => {
    // the old region market took ?realm=&faction=
    const qs = new URLSearchParams(location.searchStr)
    if (qs.has('realm') || qs.has('faction')) {
      throw redirect({
        href: legacyHref(context.region, search.next ?? '', location.searchStr),
        statusCode: 301,
      })
    }
  },
  head: ({ params }) => {
    const region = regionLabel(params.region)
    return pageHead(
      m.chooser_headTitle({ region }),
      m.chooser_headDescription({ region }),
    )
  },
  component: Chooser,
})

function Chooser() {
  const { region } = Route.useRouteContext()
  const { next = '' } = Route.useSearch()
  return <HouseChooser region={region} next={next} />
}
