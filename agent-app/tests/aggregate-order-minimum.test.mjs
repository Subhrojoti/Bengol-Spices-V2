import test from "node:test";
import assert from "node:assert/strict";
import { orderMinimumProblem, orderPacketCount } from "../src/utils/aggregateOrderMinimum.ts";

test("minimum uses packet units, chain size and the live quantity of each line", () => {
  const first = { uom: "packet", quantity: 10 };
  const chain = { uom: "chain", quantity: 2, packetsPerChain: 10 };
  const other = { uom: "kg", quantity: 10 };
  assert.equal(orderPacketCount([first, chain, other]), 30);
  assert.equal(orderMinimumProblem(30, 30), "");
  assert.match(orderMinimumProblem(30, orderPacketCount([chain])), /add 10 more packets/);
  assert.match(orderMinimumProblem(31, 30), /add 1 more packet to/);
  assert.equal(orderPacketCount([first, { ...chain, quantity: 0 }]), 10);
  assert.equal(orderPacketCount([{ ...chain, packetsPerChain: undefined }]), null);
  assert.equal(orderPacketCount([{ ...first, quantity: 1.5 }]), null);
  assert.equal(orderMinimumProblem(0, null), "");
});
