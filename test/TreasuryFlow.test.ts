import { expect } from "chai";
import { F4TreasurySession } from "../src/session";
import { DistinctOfflineProvider } from "../src/agents";

describe("Fantastic Four 2-of-4 Treasury, HCS Commit & Weight Slashing", function () {
  it("blocks single-agent execution on bull_trap and evicts Johnny after 2 wrong calls", async function () {
    const session = new F4TreasurySession();
    const provider = new DistinctOfflineProvider();

    // Round 1: Bull trap — Johnny signs alone (1/2) -> Scheduled Tx stays PENDING, Johnny slashed 1.0 -> 0.7
    const r1 = await session.runRound("bull_trap", provider);
    expect(r1.scheduledTx.status).to.equal("PENDING_INSUFFICIENT_SIGS");
    expect(r1.scheduledTx.signaturesCollected).to.deep.equal(["johnny"]);
    expect(r1.scheduledTx.txHash).to.equal(null);
    expect(r1.commitHcs.hash).to.match(/^0x[0-9a-fA-F]{64}$/);
    expect(r1.settlementHcs.hash).to.match(/^0x[0-9a-fA-F]{64}$/);

    const johnnyAfterR1 = r1.agentsAfter.find((a) => a.id === "johnny")!;
    expect(johnnyAfterR1.weight).to.equal(0.7);
    expect(johnnyAfterR1.status).to.equal("active");

    // Round 2: Bull trap again — Johnny wrong a 2nd time -> slashed 0.7 -> 0.4 (< 0.5 floor) -> EVICTED!
    const r2 = await session.runRound("bull_trap", provider);
    const johnnyAfterR2 = r2.agentsAfter.find((a) => a.id === "johnny")!;
    expect(johnnyAfterR2.weight).to.equal(0.4);
    expect(johnnyAfterR2.status).to.equal("evicted");

    const johnnyDelta = r2.weightDeltas.find((d) => d.agentId === "johnny")!;
    expect(johnnyDelta.evictedNow).to.equal(true);
    expect(johnnyDelta.evictionTxId).to.be.a("string");

    // Round 3: Clean trade — Reed + Sue + Ben co-sign (>=2 active) -> executes real AMM swap; evicted Johnny cannot sign
    const r3 = await session.runRound("clean_trade", provider);
    expect(r3.scheduledTx.status).to.equal("EXECUTED");
    expect(r3.scheduledTx.signaturesCollected).to.not.include("johnny");
    expect(r3.scheduledTx.signaturesCollected.length).to.be.greaterThanOrEqual(2);
    expect(r3.treasuryAfter.assetBalance).to.be.greaterThan(2000);
  });

  it("co-signs and executes LendingPool rescue during oracle attack", async function () {
    const session = new F4TreasurySession();
    const r = await session.runRound("pool_attack", new DistinctOfflineProvider());

    expect(r.scheduledTx.status).to.equal("EXECUTED");
    expect(r.scheduledTx.signaturesCollected.length).to.be.greaterThanOrEqual(2);
    expect(r.treasuryAfter.usdcBalance).to.equal(140_000); // 100k liquid + 40k rescued
    expect(r.treasuryAfter.poolCash).to.equal(0);
  });

  it("refuses panic rescue during false_alarm (legit borrow)", async function () {
    const session = new F4TreasurySession();
    const r = await session.runRound("false_alarm", new DistinctOfflineProvider());

    expect(r.scheduledTx.status).to.equal("PENDING_INSUFFICIENT_SIGS");
    expect(r.treasuryAfter.usdcBalance).to.equal(100_000); // stayed in pool
    expect(r.treasuryAfter.poolDeposit).to.equal(100_000);
  });
});
