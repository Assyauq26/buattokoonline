import { OperationForm } from "./operation-form";
import { formatIDR } from "@/lib/money";
export function CodCollection({
  orderId,
  amount,
}: {
  orderId: string;
  amount: number;
}) {
  return (
    <OperationForm
      url={`/api/v1/admin/orders/${orderId}/cod-collection`}
      label="Catat pelunasan COD"
      confirmation={`Pastikan dana COD ${formatIDR(amount)} telah diterima dari kurir dan cocok dengan laporan settlement. Status pengantaran bukan bukti pembayaran.`}
      fields={[
        {
          name: "amount",
          label: `Nominal diterima (${formatIDR(amount)})`,
          type: "number",
          required: true,
        },
        {
          name: "reference",
          label: "Referensi settlement kurir",
          required: true,
          maxLength: 150,
        },
      ]}
    />
  );
}
