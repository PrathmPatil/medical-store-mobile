import { Linking } from 'react-native';

export type PurchaseRequestLine = {
  medicine_id: number;
  name: string;
  qty: number;
  unit?: string;
};

export function composePurchaseRequestMessage(input: {
  shopName: string;
  shopPhone?: string;
  supplierName?: string;
  poNo?: string;
  lines: PurchaseRequestLine[];
}) {
  const header = [
    `Purchase request from ${input.shopName || 'MediCare Medical Store'}`,
    input.poNo ? `PO: ${input.poNo}` : null,
    input.supplierName ? `Supplier: ${input.supplierName}` : null,
    input.shopPhone ? `Shop phone: ${input.shopPhone}` : null,
    '',
    'Please supply:',
  ]
    .filter(Boolean)
    .join('\n');

  const body = input.lines
    .map((line, index) => {
      const unit = line.unit ? ` ${line.unit}` : '';
      return `${index + 1}. ${line.name} × ${line.qty}${unit}`;
    })
    .join('\n');

  return `${header}\n${body}\n\nPlease confirm availability, rates, and ETA. Thank you.`;
}

export function mailtoPurchaseRequest(input: {
  email: string;
  shopName: string;
  poNo?: string;
  body: string;
}) {
  const subject = encodeURIComponent(
    input.poNo
      ? `Purchase order ${input.poNo} from ${input.shopName || 'MediCare'}`
      : `Purchase request from ${input.shopName || 'MediCare'}`
  );
  return `mailto:${encodeURIComponent(input.email)}?subject=${subject}&body=${encodeURIComponent(input.body)}`;
}

export async function openPurchaseChannel(url: string) {
  const can = await Linking.canOpenURL(url);
  if (!can) throw new Error('Cannot open this channel on this device');
  await Linking.openURL(url);
}
