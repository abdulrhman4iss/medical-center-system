import assert from "node:assert/strict";
import { MEDICINE_UNITS, unitPrice, medicinePrices, lineStockPackets,
  formatStock, validateMedicineStructure, stripsPerPacket }
  from "../src/medicineUnits.js";
import { linkedPatientIds, groupPatients } from "../src/doctorPatients.js";

let passed = 0;
const check = (name, fn) => { fn(); passed += 1; console.log("ok -", name); };

// كرتون 10 باكت، الباكت شريطين، الشريط 10 حبات، سعر الباكت 750
const med = { packets_per_carton: 10, strips_per_packet: 2, pills_per_strip: 10,
  sale_price: 750, quantity: 20 };

check("units list carton to half pill", () =>
  assert.deepEqual(MEDICINE_UNITS, ["كرتون", "باكت", "شريط", "حبة", "نص حبة"]));
check("carton price auto", () => assert.equal(unitPrice(med, "كرتون"), 7500));
check("packet price is base", () => assert.equal(unitPrice(med, "باكت"), 750));
check("strip price auto half packet", () => assert.equal(unitPrice(med, "شريط"), 375));
check("one pill prices itself", () => assert.equal(unitPrice(med, "حبة"), 37.5));
check("half pill price auto", () => assert.equal(unitPrice(med, "نص حبة"), 18.75));
check("all prices together", () => assert.deepEqual(medicinePrices(med),
  { carton: 7500, packet: 750, strip: 375, pill: 37.5, halfPill: 18.75 }));
check("selling 1 pill deducts 1/20 packet", () =>
  assert.equal(lineStockPackets(med, 1, "حبة"), 0.05));
check("selling 1 half pill deducts 1/40 packet", () =>
  assert.equal(lineStockPackets(med, 1, "نص حبة"), 0.025));
check("selling 2 strips deducts 1 packet", () =>
  assert.equal(lineStockPackets(med, 2, "شريط"), 1));
check("selling 1 carton deducts 10 packets", () =>
  assert.equal(lineStockPackets(med, 1, "كرتون"), 10));
check("legacy row without unit = packet", () =>
  assert.equal(lineStockPackets(med, 3, undefined), 3));
check("legacy unit_contains is strips per packet", () =>
  assert.equal(stripsPerPacket({ unit_contains: 3 }), 3));
check("stock breakdown shown", () =>
  assert.equal(formatStock(med), "20 باكت = 40 شريط = 400 حبة"));
check("structure validation rejects zero", () =>
  assert.match(validateMedicineStructure({ ...med, pills_per_strip: 0 }), /حبات في الشريط/));
check("structure validation accepts complete", () =>
  assert.equal(validateMedicineStructure(med), ""));

const bookings = [{ doctor: 1, patient: 5 }, { doctor: 2, patient: 6 }];
const lab = [{ doctor: 1, patient: 7 }, { doctor: 1, patient: 5 }];
check("doctor linked patients from all documents", () =>
  assert.deepEqual([...linkedPatientIds(1, [bookings, lab])].sort(), [5, 7]));
check("no doctor = no linked filter", () =>
  assert.equal(linkedPatientIds(null, [bookings]).size, 0));
check("patients grouped linked first, rest still pickable", () => {
  const { linked, others } = groupPatients(
    [{ id: 5 }, { id: 6 }, { id: 7 }], new Set([5, 7]));
  assert.deepEqual(linked.map((p) => p.id), [5, 7]);
  assert.deepEqual(others.map((p) => p.id), [6]);
});

console.log(`\n${passed} passed`);
