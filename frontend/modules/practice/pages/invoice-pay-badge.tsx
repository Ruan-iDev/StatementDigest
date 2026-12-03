import { Badge } from "@/components/ui/badge";
import { invoicePayLabel } from "@/modules/practice/lib/types";

export function InvoicePayBadge({
  row,
  title,
}: {
  row: {
    status?: string | null;
    amount?: string | number | null;
    amount_paid?: string | number | null;
    balance?: string | number | null;
  };
  title?: string;
}) {
  const mark = invoicePayLabel(row);
  return (
    <Badge variant={mark.variant} title={title}>
      {mark.label}
    </Badge>
  );
}
