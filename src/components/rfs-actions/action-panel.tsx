import type { AvailableAction } from "@/lib/actions";
import { CancelAction } from "./cancel-action";
import { ClaimAction } from "./claim-action";
import { FinalizeAction } from "./finalize-action";
import { FundAction } from "./fund-action";
import { PurchaseOrReadAction } from "./purchase-or-read-action";
import { ReviewAction } from "./review-action";
import { SubmitSkillForm } from "./submit-skill-form";
import { UnclaimAction } from "./unclaim-action";

const assertNever = (value: never): never => {
  throw new Error(`Unsupported marketplace action: ${JSON.stringify(value)}`);
};

export function ActionPanel({
  actions,
  signedIn,
}: {
  actions: AvailableAction[];
  signedIn: boolean;
}) {
  return (
    <div className="space-y-4 mt-4">
      {actions.map((action) => {
        switch (action.kind) {
          case "fund":
            return <FundAction key={action.kind} action={action} />;
          case "cancel":
            return <CancelAction key={action.kind} action={action} />;
          case "claim":
            return (
              <ClaimAction key={action.kind} action={action} signedIn={signedIn} />
            );
          case "unclaim":
            return <UnclaimAction key={action.kind} action={action} />;
          case "submit":
            return <SubmitSkillForm key={action.kind} action={action} />;
          case "review":
            return <ReviewAction key={action.kind} action={action} />;
          case "finalize":
            return <FinalizeAction key={action.kind} action={action} />;
          case "purchase":
          case "read":
            return <PurchaseOrReadAction key={action.kind} action={action} />;
          default:
            return assertNever(action);
        }
      })}
    </div>
  );
}
