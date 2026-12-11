import type { Metadata } from "next"
import Link from "next/link"
import { fetchQuery } from "convex/nextjs"
import { api } from "../../../convex/_generated/api"
import { MarketplaceRow } from "@/components/marketplace-row"
import type { MarketplaceSortOption } from "@/lib/api/parsers"
import type { MarketplacePage } from "@/lib/marketplace"

export const dynamic = "force-dynamic"

export const metadata: Metadata = { title: "Browse | Oboe" }

const isStatus = (value: string | undefined) =>
  value === "open" ||
  value === "funded" ||
  value === "in_review" ||
  value === "published"

const isSort = (value: string | undefined): value is MarketplaceSortOption =>
  value === "recent" ||
  value === "bounty" ||
  value === "nearly_funded" ||
  value === "popular"

export default async function BrowsePage({
  searchParams,
}: {
  searchParams: Promise<{
    status?: string
    q?: string
    sort?: string
    cursor?: string
  }>
}) {
  const params = await searchParams
  const status = isStatus(params.status) ? params.status : undefined
  const sort = isSort(params.sort) ? params.sort : "recent"
  const convexUrl = process.env.NEXT_PUBLIC_CONVEX_URL?.trim()
  let marketplace: MarketplacePage = { items: [], nextCursor: null, isDone: true }
  if (convexUrl) {
    try {
      marketplace = await fetchQuery(api.marketplace.list, {
        status,
        q: params.q,
        sort,
        cursor: params.cursor,
        limit: 24,
      })
    } catch {
      // Render empty browse shell cleanly when backend is unreachable or unconfigured.
    }
  }

  const buildBrowseHref = (overrides: {
    status?: string | null
    sort?: string | null
    q?: string | null
    cursor?: string | null
  }) => {
    const query: Record<string, string> = {}
    const nextStatus =
      overrides.status === undefined ? status : overrides.status ?? undefined
    const nextSort =
      overrides.sort === undefined ? sort : overrides.sort ?? "recent"
    const nextQ = overrides.q === undefined ? params.q : overrides.q ?? undefined
    const nextCursor =
      overrides.cursor === undefined
        ? undefined
        : overrides.cursor ?? undefined

    if (nextStatus) query.status = nextStatus
    if (nextSort && nextSort !== "recent") query.sort = nextSort
    if (nextQ) query.q = nextQ
    if (nextCursor) query.cursor = nextCursor

    return { pathname: "/browse", query }
  }

  const pills = [
    { label: "all", href: buildBrowseHref({ status: null }), active: !status },
    { label: "open", href: buildBrowseHref({ status: "open" }), active: status === "open" },
    { label: "funded", href: buildBrowseHref({ status: "funded" }), active: status === "funded" },
    {
      label: "in review",
      href: buildBrowseHref({ status: "in_review" }),
      active: status === "in_review",
    },
    {
      label: "published",
      href: buildBrowseHref({ status: "published" }),
      active: status === "published",
    },
  ]

  const sortOptions: Array<{ value: MarketplaceSortOption; label: string }> = [
    { value: "recent", label: "recent" },
    { value: "bounty", label: "bounty" },
    { value: "nearly_funded", label: "nearly funded" },
    { value: "popular", label: "popular" },
  ]

  return (
    <section>
      <h1 className="text-xl font-medium tracking-tight mb-6 mt-8">Browse</h1>

      <div className="flex items-center gap-3 mb-4 flex-wrap">
        {pills.map((pill) => (
          <Link
            key={pill.label}
            href={pill.href}
            className={
              pill.active
                ? "font-mono text-xs px-2.5 py-1 rounded-full bg-gray-900 text-white"
                : "font-mono text-xs px-2.5 py-1 rounded-full text-muted-foreground ring-1 ring-gray-200 hover:ring-gray-300"
            }
          >
            {pill.label}
          </Link>
        ))}
        <form action="/browse" method="get" className="w-full max-w-sm">
          {status ? <input type="hidden" name="status" value={status} /> : null}
          {sort !== "recent" ? <input type="hidden" name="sort" value={sort} /> : null}
          <input
            name="q"
            defaultValue={params.q ?? ""}
            type="text"
            placeholder="search skills and requests..."
            className="bg-gray-50 border border-gray-200 rounded-md px-3 py-1.5 font-mono text-sm placeholder:text-gray-400 w-full"
          />
        </form>
      </div>

      <div className="flex items-center gap-2 mb-6 flex-wrap text-xs font-mono text-muted-foreground">
        <span>sort:</span>
        {sortOptions.map((option) => (
          <Link
            key={option.value}
            href={buildBrowseHref({ sort: option.value })}
            className={
              sort === option.value
                ? "underline underline-offset-2 text-foreground font-semibold"
                : "hover:text-foreground"
            }
          >
            {option.label}
          </Link>
        ))}
      </div>

      <div className="flex items-center gap-4 px-3 py-2 text-xs font-mono uppercase text-muted-foreground border-b border-gray-200 mb-1">
        <span className="flex-1">title</span>
        <span className="w-20">status</span>
        <span className="hidden sm:block w-28 text-right">funded</span>
        <span className="hidden md:block w-24">author</span>
      </div>

      {marketplace.items.map((item) => (
        <MarketplaceRow key={item.itemId} item={item} />
      ))}
      {marketplace.nextCursor ? (
        <Link
          href={buildBrowseHref({ cursor: marketplace.nextCursor })}
          className="mt-4 inline-block font-mono text-xs underline underline-offset-2"
        >
          next page
        </Link>
      ) : null}
    </section>
  )
}
