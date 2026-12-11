"use client";

import { useRouter } from "next/navigation";

import type { AvailableAction } from "@/lib/actions";
import {
  responseErrorMessage,
  useApiAction,
} from "@/lib/client/use-api-action";
import { ActionStatus } from "./action-status";

type CancelActionModel = Extract<AvailableAction, { kind: "cancel" }>;

export function CancelAction({ action }: { action: CancelActionModel }) {
  const router = useRouter();
  const apiAction = useApiAction<void>({
    successMessage: () => "Request cancelled.",
    onSuccess: () => router.refresh(),
  });

  const cancel = () =>
    apiAction.run(async () => {
      const response = await fetch(`/api/rfs/${action.rfsId}/cancel`, {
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
        onClick={() => void cancel()}
        disabled={apiAction.isSubmitting}
        className="w-full ring-1 ring-rose-300 text-rose-700 font-mono text-xs px-3 py-2 rounded-md hover:bg-rose-50 disabled:opacity-60"
      >
        cancel unfunded request
      </button>
      <ActionStatus
        message={apiAction.state.message}
        isError={apiAction.state.phase === "error"}
      />
    </div>
  );
}
