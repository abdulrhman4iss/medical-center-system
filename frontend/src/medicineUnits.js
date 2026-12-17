// Medicine packaging units: كرتون > باكت > شريط > حبة > نص حبة.
// Stock (medicines.quantity) and sale/purchase price are per باكت (packet);
// every other unit's price and stock effect is derived automatically, so
// selling one pill prices itself and deducts its fraction of a packet.
export const MEDICINE_UNITS = ["كرتون", "باكت", "شريط", "حبة", "نص حبة"];

const posInt = (value, fallback = 1) => {
  const n = Math.floor(Number(value));
  return Number.isFinite(n) && n >= 1 ? n : fallback;
};

export const packetsPerCarton = (med) => posInt(med?.packets_per_carton, 1);
// Legacy rows only had unit_contains = strips inside the packet.
export const stripsPerPacket = (med) =>
  posInt(med?.strips_per_packet ?? med?.unit_contains, 1);
export const pillsPerStrip = (med) => posInt(med?.pills_per_strip, 1);
export const pillsPerPacket = (med) => stripsPerPacket(med) * pillsPerStrip(med);

export function validateMedicineStructure(med) {
  for (const [key, label] of [
    ["packets_per_carton", "باكتات في الكرتون"],
    ["strips_per_packet", "أشرطة في الباكت"],
    ["pills_per_strip", "حبات في الشريط"]]) {
    const v = Number(med?.[key]);
    if (!Number.isInteger(v) || v < 1)
      return `${label}: اكتب عددًا صحيحًا أكبر من صفر`;
  }
  return "";
}

// How many packets one unit of `unit` equals.
export function unitFactorPackets(med, unit) {
  switch (unit) {
    case "كرتون": return packetsPerCarton(med);
    case "شريط": return 1 / stripsPerPacket(med);
    case "حبة": return 1 / pillsPerPacket(med);
    case "نص حبة": return 0.5 / pillsPerPacket(med);
    default: return 1; // باكت (and legacy rows without a unit)
  }
}

const round2 = (v) => Math.round((Number(v) || 0) * 100) / 100;

// Automatic price of one unit, derived from the packet sale price.
export const unitPrice = (med, unit) =>
  round2(Number(med?.sale_price || 0) * unitFactorPackets(med, unit));

export const medicinePrices = (med) => ({
  carton: unitPrice(med, "كرتون"),
  packet: unitPrice(med, "باكت"),
  strip: unitPrice(med, "شريط"),
  pill: unitPrice(med, "حبة"),
  halfPill: unitPrice(med, "نص حبة"),
});

// Stock effect, in packets, of selling `quantity` of `unit`.
export const lineStockPackets = (med, quantity, unit) =>
  (Number(quantity) || 0) * unitFactorPackets(med, unit);

const trim = (v) => {
  const n = Math.round((Number(v) || 0) * 10000) / 10000;
  return Number.isInteger(n) ? String(n) : String(n);
};

// "20 باكت = 40 شريط = 400 حبة" — the whole packaging shown at a glance.
export function formatStock(med) {
  const packets = Number(med?.quantity || 0);
  return `${trim(packets)} باكت = ${trim(packets * stripsPerPacket(med))} شريط = ${trim(packets * pillsPerPacket(med))} حبة`;
}

export function formatStructure(med) {
  return `الكرتون ${packetsPerCarton(med)} باكت، الباكت ${stripsPerPacket(med)} شريط، الشريط ${pillsPerStrip(med)} حبة`;
}
