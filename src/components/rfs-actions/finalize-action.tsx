"use client";

import { useRouter } from "next/navigation";

import type { AvailableAction } from "@/lib/actions";
import {
  responseErrorMessage,
  useApiAction,
} from "@/lib/client/use-api-action";
import { ActionStatus } from "./action-status";

type FinalizeActionModel = Extract<AvailableAction, { kind: "finalize" }>;

export function FinalizeAction({ action }: { action: FinalizeActionModel }) {
  const router = useRouter();
  const apiAction = useApiAction<void>({
    successMessage: () => "Submission finalized and published.",
    onSuccess: () => router.refresh(),
  });

  const finalize = () =>
    apiAction.run(async () => {
      const response = await fetch(`/api/rfs/${action.rfsId}/finalize`, {
        method: "POST",
      });
      if (!response.ok) {
        throw new Error(await responseErrorMessage(response));
      }
    });

  return (
    <div className="space-y-2 border-t border-border pt-3">
      <button
        type="button"
        onClick={() => void finalize()}
        disabled={apiAction.isSubmitting}
        className="w-full bg-gray-900 text-white font-mono text-xs px-3 py-2 rounded-md disabled:opacity-60"
      >
        finalize expired review
      </button>
      <ActionStatus
        message={apiAction.state.message}
        isError={apiAction.state.phase === "error"}
      />
    </div>
  );
}
