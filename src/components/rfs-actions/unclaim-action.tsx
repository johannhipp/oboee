"use client";

import { useRouter } from "next/navigation";

import type { AvailableAction } from "@/lib/actions";
import {
  responseErrorMessage,
  useApiAction,
} from "@/lib/client/use-api-action";
import { ActionStatus } from "./action-status";

type UnclaimActionModel = Extract<AvailableAction, { kind: "unclaim" }>;

export function UnclaimAction({ action }: { action: UnclaimActionModel }) {
  const router = useRouter();
  const apiAction = useApiAction<void>({
    successMessage: () => "Claim released.",
    onSuccess: () => router.refresh(),
  });

  const unclaim = () =>
    apiAction.run(async () => {
      const response = await fetch(`/api/rfs/${action.rfsId}/unclaim`, {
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
        onClick={() => void unclaim()}
        disabled={apiAction.isSubmitting}
        className="w-full ring-1 ring-gray-300 text-gray-700 font-mono text-xs px-3 py-2 rounded-md hover:bg-gray-50 disabled:opacity-60"
      >
        release claim
      </button>
      <ActionStatus
        message={apiAction.state.message}
        isError={apiAction.state.phase === "error"}
      />
    </div>
  );
}
