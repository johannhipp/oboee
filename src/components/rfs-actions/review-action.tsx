"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

import type { AvailableAction } from "@/lib/actions";
import {
  responseErrorMessage,
  useApiAction,
} from "@/lib/client/use-api-action";
import { ActionStatus } from "./action-status";

type ReviewActionModel = Extract<AvailableAction, { kind: "review" }>;

export function ReviewAction({ action }: { action: ReviewActionModel }) {
  const router = useRouter();
  const [reason, setReason] = useState("");
  const apiAction = useApiAction<string>({
    successMessage: (nextState) =>
      nextState === "published"
        ? "Submission approved and published."
        : nextState === "funded"
          ? "Submission rejected; request returned to funded."
          : "Review vote recorded.",
    onSuccess: () => router.refresh(),
  });

  const submitReview = (decision: "approve" | "reject") =>
    apiAction.run(async () => {
      const response = await fetch(`/api/rfs/${action.rfsId}/review`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          decision,
          ...(reason.trim() ? { reason: reason.trim() } : {}),
        }),
      });
      if (!response.ok) {
        throw new Error(await responseErrorMessage(response));
      }
      const payload = (await response.json()) as { nextState?: string };
      return payload.nextState ?? "in_review";
    });

  return (
    <div className="space-y-2 border-t border-border pt-3">
      <p className="text-xs font-mono uppercase text-muted-foreground">
        optimistic review
      </p>
      {action.reviewEndsAt ? (
        <p className="text-xs font-mono text-muted-foreground">
          auto-publishes {new Date(action.reviewEndsAt).toLocaleString("en-US")}
        </p>
      ) : null}
      <label htmlFor={`review-reason-${action.rfsId}`} className="sr-only">
        review note
      </label>
      <input
        id={`review-reason-${action.rfsId}`}
        value={reason}
        onChange={(event) => setReason(event.target.value)}
        placeholder="optional review note"
        className="w-full bg-gray-50 border border-gray-200 rounded-md px-3 py-1.5 font-mono text-xs"
      />
      <div className="flex gap-2">
        <button
          type="button"
          onClick={() => void submitReview("approve")}
          disabled={apiAction.isSubmitting}
          className="flex-1 bg-emerald-700 text-white font-mono text-xs px-3 py-2 rounded-md disabled:opacity-60"
        >
          approve
        </button>
        <button
          type="button"
          onClick={() => void submitReview("reject")}
          disabled={apiAction.isSubmitting}
          className="flex-1 ring-1 ring-rose-300 text-rose-700 font-mono text-xs px-3 py-2 rounded-md hover:bg-rose-50 disabled:opacity-60"
        >
          reject
        </button>
      </div>
      <ActionStatus
        message={apiAction.state.message}
        isError={apiAction.state.phase === "error"}
      />
    </div>
  );
}
