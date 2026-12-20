import test from "node:test";
import assert from "node:assert/strict";
import {
  buildAssignmentComparison,
  type SeatSnapshot,
} from "../src/services/optimizer.service";

test("buildAssignmentComparison classifies LOCKED, NEWLY_ASSIGNED, MOVED, and UNCHANGED", () => {
  const guests = [
    { guestId: 1, name: "Aarav", groupId: "G1", priority: "HIGH" },
    { guestId: 2, name: "Meera", groupId: "G1", priority: "MEDIUM" },
    { guestId: 3, name: "Rohan", groupId: "G2", priority: "MEDIUM" },
    { guestId: 4, name: "Priya", groupId: "G3", priority: "HIGH" },
  ];

  const seatLookup = new Map<number, SeatSnapshot>([
    [10, { seat_id: 10, unit_number: 1, seat_number: 1, label: "Table 1 · Seat 1" }],
    [11, { seat_id: 11, unit_number: 1, seat_number: 2, label: "Table 1 · Seat 2" }],
    [20, { seat_id: 20, unit_number: 2, seat_number: 1, label: "Table 2 · Seat 1" }],
    [30, { seat_id: 30, unit_number: 3, seat_number: 1, label: "Table 3 · Seat 1" }],
  ]);

  const previousMap = new Map([
    [1, { seatId: 10, isLocked: true }],
    [2, { seatId: 20, isLocked: false }],
    [4, { seatId: 30, isLocked: false }],
  ]);

  const newMap = new Map([
    [1, { seatId: 10, isLocked: true }],
    [2, { seatId: 11, isLocked: false }],
    [3, { seatId: 20, isLocked: false }],
    [4, { seatId: 30, isLocked: false }],
  ]);

  const rows = buildAssignmentComparison(guests, seatLookup, previousMap, newMap);
  assert.equal(rows.length, 4);
  assert.equal(rows[0].status, "LOCKED");
  assert.equal(rows[1].status, "MOVED");
  assert.equal(rows[1].previous_seat?.seat_id, 20);
  assert.equal(rows[1].new_seat?.seat_id, 11);
  assert.equal(rows[2].status, "NEWLY_ASSIGNED");
  assert.equal(rows[2].previous_seat, null);
  assert.equal(rows[2].new_seat?.seat_id, 20);
  assert.equal(rows[3].status, "UNCHANGED");
});
