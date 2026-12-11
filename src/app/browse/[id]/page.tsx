import type { Metadata } from "next"
import { fetchQuery } from "convex/nextjs"
import { api } from "../../../../convex/_generated/api"
import { AsciiBox } from "@/components/ascii-box"
import { ProgressBar } from "@/components/progress-bar"
import { StatusBadge } from "@/components/status-badge"
import { ActionPanel } from "@/components/rfs-actions/action-panel"
import { CopyId } from "@/components/copy-id"
import { fetchAuthQuery, isAuthenticated } from "@/lib/auth-server"
import { MoneyText } from "@/components/money-text"

export const dynamic = "force-dynamic"

export async function generateMetadata({
  params,
}: {
  params: Promise<{ id: string }>
}): Promise<Metadata> {
  const { id } = await params
  try {
    const detail = await fetchQuery(api.skills.getByRfs, { rfsId: id })
    return { title: detail.rfs ? `${detail.rfs.title} | Oboe` : "Not found | Oboe" }
  } catch {
    return { title: "Not found | Oboe" }
  }
}

export default async function Page({
  params,
}: {
  params: Promise<{ id: string }>
}) {
  const { id } = await params
  const signedIn = await isAuthenticated()
  const detailPromise = signedIn
    ? fetchAuthQuery(api.skills.getByRfs, { rfsId: id })
    : fetchQuery(api.skills.getByRfs, { rfsId: id })

  let detail: Awaited<typeof detailPromise>
  let contributions: Awaited<ReturnType<typeof fetchQuery<typeof api.rfs.listContributions>>>
  try {
    ;[detail, contributions] = await Promise.all([
      detailPromise,
      fetchQuery(api.rfs.listContributions, { rfsId: id }),
    ])
  } catch {
    return (
      <div className="py-16 text-center text-muted-foreground font-mono text-sm">
        rfs not found
      </div>
    )
  }

  const rfs = detail.rfs

  if (!rfs) {
    return (
      <div className="py-16 text-center text-muted-foreground font-mono text-sm">
        rfs not found
      </div>
    )
  }

  const skill = detail.skill
  const displayStatus = rfs.status

  return (
    <div className="flex flex-col lg:flex-row gap-8 my-8">
      <div className="flex-1 min-w-0">
        <h1 className="text-2xl font-medium tracking-tight break-words">{rfs.title}</h1>
        <div className="mt-2">
          <StatusBadge status={displayStatus} />
        </div>
        <div className="text-sm font-mono mt-1 flex items-center gap-1">
          <span className="text-muted-foreground">by</span>
          <CopyId id={rfs.authorUserId} className="text-sm" />
        </div>

        <AsciiBox title="scope" className="mt-6">
          <p className="text-sm leading-relaxed break-words">{rfs.scope}</p>
          <p className="text-sm leading-relaxed mt-2 break-words">{rfs.description}</p>
        </AsciiBox>

        {(rfs.status === "published" || rfs.status === "in_review") && skill && (
          <AsciiBox
            title={rfs.status === "in_review" ? "submission in review" : "skill preview"}
            className="mt-6"
          >
            <p className="text-sm leading-relaxed break-words">
              {skill.summary}
            </p>
            {skill.contentSha256 ? (
              <p className="text-xs text-muted-foreground mt-2 font-mono break-all">
                sha256: {skill.contentSha256}
              </p>
            ) : null}
            <p className="text-xs text-muted-foreground mt-2 font-mono">
              {rfs.status === "in_review"
                ? "optimistic review window active before public purchase"
                : "buy to read full skill"}
            </p>
          </AsciiBox>
        )}
      </div>

      <div className="lg:w-72 lg:shrink-0 lg:sticky lg:top-20 lg:self-start">
        <AsciiBox title="funding">
          <ProgressBar
            current={rfs.currentAmountBaseUnits}
            goal={rfs.fundingThresholdBaseUnits}
          />

          <div className="mt-4 space-y-1 text-sm font-mono text-muted-foreground">
            <p>{rfs.backerCount ?? contributions.length} backers</p>
            <p>
              created{" "}
              {new Date(rfs._creationTime).toLocaleDateString("en-US", {
                month: "short",
                day: "numeric",
                year: "numeric",
              })}
            </p>
            {rfs.status === "funded" && rfs.claimExpiresAt ? (
              <p>
                claim lease until{" "}
                {new Date(rfs.claimExpiresAt).toLocaleDateString("en-US", {
                  month: "short",
                  day: "numeric",
                })}
              </p>
            ) : null}
            {rfs.status === "in_review" && rfs.reviewEndsAt ? (
              <p>
                review ends{" "}
                {new Date(rfs.reviewEndsAt).toLocaleString("en-US", {
                  month: "short",
                  day: "numeric",
                  hour: "2-digit",
                  minute: "2-digit",
                })}
              </p>
            ) : null}
          </div>

          <ActionPanel actions={detail.availableActions} signedIn={signedIn} />

          <div className="mt-4 border-t border-border pt-3">
            <h3 className="text-xs font-mono uppercase text-muted-foreground mb-2">
              backers
            </h3>
            {contributions.slice(0, 3).map((c) => {
              return (
                <div
                  key={c.id}
                  className="flex justify-between font-mono text-sm"
                >
                  <CopyId
                    id={
                      c.contributor.kind === "user"
                        ? c.contributor.userId
                        : c.contributor.paymentReference
                    }
                    className="text-sm"
                  />
                  <MoneyText baseUnits={c.amountBaseUnits} />
                </div>
              )
            })}
            {contributions.length === 0 && (
              <p className="text-xs text-muted-foreground font-mono">
                no backers yet
              </p>
            )}
          </div>
        </AsciiBox>
      </div>
    </div>
  )
}
