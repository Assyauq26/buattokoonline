// Adapted from AlfinAI/QrisMerchantID, gopay/qris.py (MIT).
// Upstream 5bc1d7b4900eb292cf2b4c4b477d2835af7e68f6. See deploy/streetstore27-gopay/backend/QrisMerchantID-LICENSE.
export type Tag = [string, string];
export function parse(payload: string): Tag[] {
  if (!/^[\x20-\x7e]+$/.test(payload) || payload.length > 4096) throw new Error('Payload QRIS tidak valid.');
  const tags: Tag[] = [];
  for (let i = 0; i < payload.length;) {
    const header = payload.slice(i, i + 4);
    if (!/^\d{4}$/.test(header)) throw new Error('Format QRIS tidak valid.');
    const size = Number(header.slice(2)), value = payload.slice(i + 4, i + 4 + size);
    if (value.length !== size || tags.some(([t]) => t === header.slice(0, 2))) throw new Error('Tag QRIS tidak valid.');
    tags.push([header.slice(0, 2), value]); i += 4 + size;
  }
  return tags;
}
export function crc16(data: string): string {
  let crc = 0xffff;
  for (const byte of new TextEncoder().encode(data)) {
    crc ^= byte << 8;
    for (let i = 0; i < 8; i++) crc = ((crc << 1) ^ ((crc & 0x8000) ? 0x1021 : 0)) & 0xffff;
  }
  return crc.toString(16).toUpperCase().padStart(4, '0');
}
export function validateStaticQris(payload: string) {
  const tags = parse(payload), values = Object.fromEntries(tags);
  if (values["01"] === "12" || ["54", "55", "56", "57"].some(tag => Object.hasOwn(values, tag)))
    throw new Error("QRIS memiliki nominal tetap atau biaya tambahan. Unggah QRIS statis tanpa nominal pembayaran.");
  if (values['00'] !== '01' || values['01'] !== '11' || values['53'] !== '360' || values['58'] !== 'ID' || !values['59'] || !values['60'] || !/^\d{4}$/.test(values['52'] || '') || !tags.some(([t]) => Number(t) >= 26 && Number(t) <= 51)) throw new Error('Gunakan QRIS statis toko berdenominasi rupiah, bukan QR transfer pribadi atau QR transaksi.');
  if (tags.at(-1)?.[0] !== '63' || !/^[0-9A-F]{4}$/.test(values['63'] || '') || crc16(payload.slice(0, -4)) !== values['63']) throw new Error('Checksum QRIS tidak cocok. Unggah ulang QRIS asli.');
  return {tags, merchantName: values['59'], merchantCity: values['60']};
}
export function injectAmount(payload: string, amount: number): string {
  if (!Number.isSafeInteger(amount) || amount < 1 || amount > 1000000000) throw new Error('Nominal pembayaran tidak valid.');
  const tags = validateStaticQris(payload).tags.filter(([t]) => t !== '63');
  // A QR with a fixed invoice amount uses point-of-initiation method 12.
  tags.find(([t]) => t === '01')![1] = '12';
  tags.push(['54', String(amount)]); tags.sort(([a], [b]) => a.localeCompare(b));
  const body = tags.map(([t,v]) => t + String(v.length).padStart(2, '0') + v).join('') + '6304';
  return body + crc16(body);
}
