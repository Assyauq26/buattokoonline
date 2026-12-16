import bwipjs from "bwip-js/node";
import { sharedVoucherPath } from "./shared-voucher";
export function createVoucherQr(origin: string, id: string) {
  return bwipjs.toBuffer({ bcid: "qrcode", text: origin + sharedVoucherPath(id), scale: 8, padding: 4, backgroundcolor: "FFFFFF", eclevel: "M" });
}
