import test from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import mongoose from "mongoose";
import { MongoMemoryServer } from "mongodb-memory-server";

const run = promisify(execFile);
const cwd = fileURLToPath(new URL("../", import.meta.url));

test("backup restores exact legacy and warehouse balances into an empty database and refuses to duplicate them", { timeout: 120000 }, async t => {
  const db = await MongoMemoryServer.create({ binary: { version: "7.0.14" } });
  t.after(() => db.stop());
  const folder = await mkdtemp(join(tmpdir(), "bengol-restore-qa-"));
  t.after(() => rm(folder, { recursive: true, force: true }));
  const uri = db.getUri().replace(/\/$/, "");
  assert.match(uri, /^mongodb:\/\/127\.0\.0\.1:\d+$/);
  const client = new mongoose.mongo.MongoClient(uri);
  await client.connect();
  t.after(() => client.close());
  const original = client.db("bengol-spices");
  const restored = client.db("qa-restore");
  const stock = new mongoose.Types.ObjectId();
  const placed = new Date("2026-10-19T06:00:00Z");
  await original.collection("products").insertOne({ _id: stock, stock: 90, uom: "packet" });
  await original.collection("warehousestocks").insertOne({ product: stock, available: 10, reserved: 0, warehouseId: "WH-0000000000000019" });
  await original.collection("orders").insertMany([{ orderId: "LEGACY", createdAt: placed }, { orderId: "NAMED", warehouseId: "WH-0000000000000019" }]);
  await original.collection("payments").insertOne({ orderId: "LEGACY", amount: 10.25 });
  const opts = { cwd, env: { ...process.env, MONGO_URI: uri }, windowsHide: true };
  await run(process.execPath, ["scripts/backup-db.js", "--out", folder], opts);
  const names = await readdir(folder);
  assert.equal(names.length, 1);
  const args = ["scripts/restore-db.js", join(folder, names[0]), "--to", uri + "/qa-restore"];
  await run(process.execPath, args, opts);
  await assert.rejects(run(process.execPath, args, opts));
  for (const { name } of await original.listCollections().toArray()) {
    const read = database => database.collection(name).find().sort({ _id: 1 }).toArray();
    assert.deepEqual(await read(restored), await read(original));
  }
});
