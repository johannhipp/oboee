import type { RfsStatus } from "../../shared/domain/status";

const statusStyles: Record<RfsStatus, string> = {
  open: "text-gray-600 ring-1 ring-gray-300",
  funded: "text-emerald-700 ring-1 ring-emerald-300 bg-emerald-50",
  in_review: "text-amber-700 ring-1 ring-amber-300 bg-amber-50",
  published: "text-gray-900 ring-1 ring-gray-400 bg-gray-100",
  cancelled: "text-rose-700 ring-1 ring-rose-300 bg-rose-50",
};

const statusLabels: Record<RfsStatus, string> = {
  open: "open",
  funded: "funded",
  in_review: "in review",
  published: "published",
  cancelled: "cancelled",
};

interface StatusBadgeProps {
  status: RfsStatus;
}

export function StatusBadge({ status }: StatusBadgeProps) {
  return (
    <span
      className={`inline-flex text-[10px] font-mono font-semibold uppercase leading-none px-1.5 py-0.5 rounded-full ${statusStyles[status]}`}
    >
      {statusLabels[status]}
    </span>
  );
}
