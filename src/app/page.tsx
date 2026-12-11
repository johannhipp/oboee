import { OBOE_ASCII } from "@/lib/constants"
import { fetchQuery } from "convex/nextjs"
import { api } from "../../convex/_generated/api"
import { MarketplaceRow } from "@/components/marketplace-row"
import { AsciiBox } from "@/components/ascii-box"
import { CopyBox } from "@/components/copy-box"
import type { MarketplacePage } from "@/lib/marketplace"

export const dynamic = "force-dynamic"

export default async function Home() {
  const convexUrl = process.env.NEXT_PUBLIC_CONVEX_URL?.trim()
  let marketplace: MarketplacePage = { items: [], nextCursor: null, isDone: true }
  let backendAvailable = Boolean(convexUrl)
  if (convexUrl) {
    try {
      marketplace = await fetchQuery(api.marketplace.list, { limit: 50 })
    } catch {
      backendAvailable = false
    }
  }
  const openRequests = marketplace.items
    .filter((item) => item.kind === "request" && item.status === "open")
    .slice(0, 4)
  const recentlyPublished = marketplace.items
    .filter((item) => item.kind === "skill")
    .slice(0, 4)

  return (
    <div className="my-8 max-w-2xl min-w-0 mx-auto">
      <div className="flex flex-col items-center text-center">
        <pre className="max-w-full overflow-hidden text-[8px] sm:text-[15px] tracking-[-1px] leading-[125%] text-gray-400 select-none whitespace-pre font-[family-name:var(--font-fira-mono)]">
          {OBOE_ASCII}
        </pre>
        <p className="text-[19px] tracking-tight text-gray-900 font-mono font-medium uppercase mt-6">
          Crowdfunded agent skills
        </p>
        <div className="mt-8 w-full max-w-xl space-y-1.5">
          <p className="text-[10px] font-mono uppercase text-muted-foreground tracking-wide">
            paste this into your agent
          </p>
          <CopyBox text="Read https://oboe.sh/SKILL.md and follow the instructions to set up oboe" />
          <a href="https://mpp.dev" className="inline-block text-[10px] font-mono text-muted-foreground underline hover:text-foreground transition-colors duration-150 pt-0.5">
            learn more about MPP by Tempo
          </a>
        </div>
      </div>

      {!backendAvailable ? (
        <div className="mt-8">
          <AsciiBox title="backend pending">
            <p className="text-xs font-mono text-muted-foreground">
              Convex backend is not connected in this Worker runtime yet.
            </p>
          </AsciiBox>
        </div>
      ) : null}

      <div className="mt-16">
        <h2 className="text-sm font-mono font-medium tracking-normal text-gray-900 uppercase mb-4">
          open requests
        </h2>
        <AsciiBox title="open">
          {openRequests.map((item) => (
            <MarketplaceRow key={item.itemId} item={item} />
          ))}
        </AsciiBox>
      </div>

      <div className="mt-8">
        <h2 className="text-sm font-mono font-medium tracking-normal text-gray-900 uppercase mb-4">
          recently published
        </h2>
        <AsciiBox title="published">
          {recentlyPublished.map((item) => (
            <MarketplaceRow key={item.itemId} item={item} />
          ))}
        </AsciiBox>
      </div>
    </div>
  )
}
