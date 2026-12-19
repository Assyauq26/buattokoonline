import bwipjs from "bwip-js/node";
import { sharedVoucherPath } from "./shared-voucher";
export async function createVoucherQr(origin: string, id: string): Promise<Buffer> {
  return bwipjs.toBuffer({ bcid: "qrcode", text: origin + sharedVoucherPath(id), scale: 8, padding: 4, backgroundcolor: "FFFFFF" });
}
