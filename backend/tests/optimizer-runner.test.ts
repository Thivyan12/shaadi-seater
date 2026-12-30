import test from "node:test";
import assert from "node:assert/strict";
import {
  checkOptimizerHealth,
  runEmbeddedOptimizer,
} from "../src/services/optimizer-runner";

test("checkOptimizerHealth succeeds with embedded Python solver", async () => {
  const health = await checkOptimizerHealth();
  assert.equal(health.ok, true);
  assert.ok(health.backend);
});

test("runEmbeddedOptimizer solves a feasible plan via child_process", async () => {
  const result = await runEmbeddedOptimizer(
    {
      arrangement_type: "TABLE",
      guests: [
        {
          guest_id: "1",
          name: "Arun",
          group_id: "101",
          family_id: "101",
          age: 72,
          priority: "HIGH",
          accessibility_required: true,
          accessibility_requirement: true,
          warm_seat_requirement: true,
          rsvp_status: "attending",
        },
        {
          guest_id: "2",
          name: "Rohan",
          group_id: "102",
          family_id: "102",
          age: 35,
          priority: "MEDIUM",
          accessibility_required: false,
          accessibility_requirement: false,
          warm_seat_requirement: false,
          rsvp_status: "attending",
        },
      ],
      seats: [
        {
          seat_id: "10",
          unit_id: "1",
          table_id: "1",
          unit_number: 1,
          seat_number: 1,
          seat_type: "WARM",
          is_accessible: true,
          accessible: true,
          front_rank: 0,
          cold_zone: false,
          blocked: false,
        },
        {
          seat_id: "20",
          unit_id: "2",
          table_id: "2",
          unit_number: 2,
          seat_number: 1,
          seat_type: "COLD",
          is_accessible: false,
          accessible: false,
          front_rank: 1,
          cold_zone: true,
          blocked: false,
        },
      ],
      tables: [
        { table_id: "1", unit_id: "1", table_name: "TABLE 1", unit_number: 1, capacity: 1, front_rank: 0, position: { x: 100, y: 100 } },
        { table_id: "2", unit_id: "2", table_name: "TABLE 2", unit_number: 2, capacity: 1, front_rank: 1, position: { x: 200, y: 100 } },
      ],
      separated_groups: [
        { rule_id: 1, g1_id: "101", g2_id: "102", separation_scope: "TABLE", rule_strength: "HARD" },
      ],
      time_limit: 10,
    },
    10
  );

  assert.ok(["OPTIMAL", "FEASIBLE"].includes(result.status));
  assert.equal(result.assignments.length, 2);
  const seatOf = Object.fromEntries(
    result.assignments.map((a: any) => [a.guest_id, a.seat_id])
  );
  assert.equal(seatOf["1"], "10");
  assert.equal(seatOf["2"], "20");
});

test("runEmbeddedOptimizer reports INFEASIBLE when warm/accessible seats are missing", async () => {
  const result = await runEmbeddedOptimizer(
    {
      arrangement_type: "TABLE",
      guests: [
        {
          guest_id: "1",
          name: "Dadi",
          group_id: "101",
          family_id: "101",
          age: 78,
          priority: "HIGH",
          accessibility_required: true,
          warm_seat_requirement: true,
          rsvp_status: "attending",
        },
      ],
      seats: [
        {
          seat_id: "10",
          unit_id: "1",
          table_id: "1",
          unit_number: 1,
          seat_number: 1,
          seat_type: "UNKNOWN",
          is_accessible: false,
          front_rank: 0,
          cold_zone: false,
          blocked: false,
        },
      ],
      time_limit: 10,
    },
    10
  );

  assert.equal(result.status, "INFEASIBLE");
  assert.ok(Array.isArray(result.errors) && result.errors.length > 0);
});
