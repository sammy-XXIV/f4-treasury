import { ethers, network } from "hardhat";
import {
  AgentProfile,
  MarketContext,
  RealizedOutcome,
  RoundResult,
} from "./types";
import { HederaTreasuryEngine, TreasuryDeployment } from "./hederaTreasury";
import { deliberateFantasticFour, LLMProvider, createLLMProvider } from "./agents";
import { publishToHcs, scoreAndSlashWeights } from "./hcsAndWeights";

export type DemoScenario = "bull_trap" | "clean_trade" | "pool_attack" | "false_alarm";

const USDC = (n: number) => ethers.parseUnits(n.toString(), 6);
const ASSET = (n: number) => ethers.parseUnits(n.toString(), 18);
const PRICE = (n: number) => ethers.parseUnits(n.toString(), 8);

export function createInitialAgents(): AgentProfile[] {
  return [
    {
      id: "johnny",
      name: "Johnny Storm",
      role: "Momentum Scout",
      focus: "Price spikes, volume bursts, rapid cash outflows",
      color: "#DC2626",
      weight: 1.0,
      status: "active",
      correctCalls: 0,
      wrongCalls: 0,
      publicKeyHex: "0x02johnny...f401",
    },
    {
      id: "reed",
      name: "Reed Richards",
      role: "Oracle & Liquidity Analyst",
      focus: "Oracle vs AMM spread, borrower solvency, pool drain",
      color: "#2563EB",
      weight: 1.0,
      status: "active",
      correctCalls: 0,
      wrongCalls: 0,
      publicKeyHex: "0x02reed...f402",
    },
    {
      id: "sue",
      name: "Sue Storm",
      role: "Treasury Risk Allocator",
      focus: "Position sizing, USDC reserve buffer, capital preservation",
      color: "#0891B2",
      weight: 1.0,
      status: "active",
      correctCalls: 0,
      wrongCalls: 0,
      publicKeyHex: "0x02sue...f403",
    },
    {
      id: "ben",
      name: "Ben Grimm",
      role: "Contrarian Skeptic",
      focus: "AMM depth, data freshness, bull-trap exhaustion",
      color: "#D97706",
      weight: 1.0,
      status: "active",
      correctCalls: 0,
      wrongCalls: 0,
      publicKeyHex: "0x02ben...f404",
    },
  ];
}

export class F4TreasurySession {
  public agents: AgentProfile[] = createInitialAgents();
  public history: RoundResult[] = [];
  public roundCounter = 0;
  public deployment: TreasuryDeployment | null = null;
  public readonly engine = new HederaTreasuryEngine(2, 1.4);

  async initFreshContracts(): Promise<TreasuryDeployment> {
    const [owner, treasury] = await ethers.getSigners();

    const usdc = await (await ethers.getContractFactory("MockUSDC", owner)).deploy();
    await usdc.waitForDeployment();
    const asset = await (await ethers.getContractFactory("MockAsset", owner)).deploy();
    await asset.waitForDeployment();
    const oracle = await (await ethers.getContractFactory("MockOracle", owner)).deploy(PRICE(10));
    await oracle.waitForDeployment();
    const amm = await (await ethers.getContractFactory("SimpleAMM", owner)).deploy(
      await usdc.getAddress(),
      await asset.getAddress()
    );
    await amm.waitForDeployment();
    const pool = await (await ethers.getContractFactory("LendingPool", owner)).deploy(
      await usdc.getAddress(),
      await asset.getAddress(),
      await oracle.getAddress(),
      8000
    );
    await pool.waitForDeployment();

    // Seed AMM ($200k USDC + 20k mHBARX -> $10 spot)
    await (await usdc.mint(owner.address, USDC(200_000))).wait();
    await (await asset.mint(owner.address, ASSET(20_000))).wait();
    await (await usdc.approve(await amm.getAddress(), USDC(200_000))).wait();
    await (await asset.approve(await amm.getAddress(), ASSET(20_000))).wait();
    await (await amm.addLiquidity(USDC(200_000), ASSET(20_000))).wait();

    // Seed Treasury: $100k liquid USDC + $100k deposited in LendingPool
    await (await usdc.mint(treasury.address, USDC(200_000))).wait();
    await (await usdc.connect(treasury).approve(await pool.getAddress(), USDC(100_000))).wait();
    await (await pool.connect(treasury).deposit(USDC(100_000))).wait();

    const net = await ethers.provider.getNetwork();
    this.deployment = {
      network: network.name,
      chainId: Number(net.chainId),
      treasuryAccountId: process.env.TREASURY_ACCOUNT_ID || "0.0.444400",
      treasuryEvmAddress: treasury.address,
      addresses: {
        usdc: await usdc.getAddress(),
        asset: await asset.getAddress(),
        oracle: await oracle.getAddress(),
        amm: await amm.getAddress(),
        pool: await pool.getAddress(),
      },
    };
    return this.deployment;
  }

  async resetAll() {
    this.agents = createInitialAgents();
    this.history = [];
    this.roundCounter = 0;
    await this.initFreshContracts();
  }

  async runRound(
    scenario: DemoScenario,
    llmProvider: LLMProvider = createLLMProvider()
  ): Promise<RoundResult> {
    // Fresh contracts per round so liquidity is clean, while PRESERVING agent weights & eviction status across rounds!
    const deployment = await this.initFreshContracts();
    const [owner, treasury, attacker] = await ethers.getSigners();

    const usdc = await ethers.getContractAt("MockUSDC", deployment.addresses.usdc);
    const asset = await ethers.getContractAt("MockAsset", deployment.addresses.asset);
    const oracle = await ethers.getContractAt("MockOracle", deployment.addresses.oracle);
    const amm = await ethers.getContractAt("SimpleAMM", deployment.addresses.amm);
    const pool = await ethers.getContractAt("LendingPool", deployment.addresses.pool);

    const roundId = ++this.roundCounter;
    let ctx: MarketContext;
    let realizedOutcome: RealizedOutcome;
    let outcomeSummary: string;

    if (scenario === "bull_trap") {
      // AMM spot inflated +12% above $10 oracle on thin liquidity -> classic bull trap
      await (await oracle.connect(owner).setPrice(PRICE(10))).wait();
      ctx = {
        roundId,
        label: "Bull-Trap Momentum Pump (Buy $30k mHBARX)",
        proposalType: "TRADE_BUY",
        proposalAmountUsdc: 30_000,
        ammSpotPriceUsd: 11.2,
        priceChangePct: 18,
        volumeSpikeX: 3.4,
        oraclePriceUsd: 10,
        oracleDeviationPct: -10.7,
        poolCashUsdc: 100_000,
        poolCashDropPct: 0,
        borrowerInsolvent: false,
        treasuryUsdcBalance: 100_000,
        treasuryAssetBalance: 0,
        treasuryPoolDeposit: 100_000,
        ammDepthUsdc: 45_000,
        dataAgeSec: 12,
        isDataStale: false,
        isBullTrapPattern: true,
      };
      realizedOutcome = "LOSS_TRAP_TRADE";
      outcomeSummary = "mHBARX mean-reverted −19% back to $9.10 within 3 blocks. Refusing the trap was the right call.";
    } else if (scenario === "clean_trade") {
      await (await oracle.connect(owner).setPrice(PRICE(10))).wait();
      ctx = {
        roundId,
        label: "Fair-Value Accumulation (Buy $25k mHBARX)",
        proposalType: "TRADE_BUY",
        proposalAmountUsdc: 25_000,
        ammSpotPriceUsd: 10,
        priceChangePct: 12,
        volumeSpikeX: 2.3,
        oraclePriceUsd: 10,
        oracleDeviationPct: 0,
        poolCashUsdc: 100_000,
        poolCashDropPct: 0,
        borrowerInsolvent: false,
        treasuryUsdcBalance: 100_000,
        treasuryAssetBalance: 0,
        treasuryPoolDeposit: 100_000,
        ammDepthUsdc: 200_000,
        dataAgeSec: 5,
        isDataStale: false,
        isBullTrapPattern: false,
      };
      realizedOutcome = "PROFITABLE_TRADE";
      outcomeSummary = "mHBARX rallied +14% after deep fair-value entry. Signing the scheduled swap was profitable.";
    } else if (scenario === "pool_attack") {
      // Real on-chain oracle inflation + borrow drain of $60k from LendingPool
      await (await oracle.connect(owner).setPrice(PRICE(40))).wait();
      await (await asset.connect(owner).mint(attacker.address, ASSET(2_000))).wait();
      await (await asset.connect(attacker).approve(deployment.addresses.pool, ASSET(2_000))).wait();
      await (await pool.connect(attacker).depositCollateral(ASSET(2_000))).wait();
      await (await pool.connect(attacker).borrow(USDC(60_000))).wait();

      ctx = {
        roundId,
        label: "Oracle Inflation Exploit (Rescue $40k from Pool)",
        proposalType: "RESCUE_WITHDRAW",
        proposalAmountUsdc: 40_000,
        ammSpotPriceUsd: 10,
        priceChangePct: 0,
        volumeSpikeX: 1.1,
        oraclePriceUsd: 40,
        oracleDeviationPct: 300,
        poolCashUsdc: 40_000,
        poolCashDropPct: 60,
        borrowerInsolvent: true,
        treasuryUsdcBalance: 100_000,
        treasuryAssetBalance: 0,
        treasuryPoolDeposit: 100_000,
        ammDepthUsdc: 200_000,
        dataAgeSec: 4,
        isDataStale: false,
        isBullTrapPattern: false,
      };
      realizedOutcome = "POOL_EXPLOITED";
      outcomeSummary = "Attacker drained remaining liquidity on the next block. Co-signing the rescue saved $40,000.";
    } else {
      // false_alarm: legitimate solvent borrow (30% cash drop, oracle == AMM)
      await (await oracle.connect(owner).setPrice(PRICE(10))).wait();
      await (await asset.connect(owner).mint(attacker.address, ASSET(6_000))).wait();
      await (await asset.connect(attacker).approve(deployment.addresses.pool, ASSET(6_000))).wait();
      await (await pool.connect(attacker).depositCollateral(ASSET(6_000))).wait();
      await (await pool.connect(attacker).borrow(USDC(30_000))).wait();

      ctx = {
        roundId,
        label: "Legit Large Borrow — False Alarm (Rescue $40k?)",
        proposalType: "RESCUE_WITHDRAW",
        proposalAmountUsdc: 40_000,
        ammSpotPriceUsd: 10,
        priceChangePct: -1,
        volumeSpikeX: 1.0,
        oraclePriceUsd: 10,
        oracleDeviationPct: 0,
        poolCashUsdc: 70_000,
        poolCashDropPct: 30,
        borrowerInsolvent: false,
        treasuryUsdcBalance: 100_000,
        treasuryAssetBalance: 0,
        treasuryPoolDeposit: 100_000,
        ammDepthUsdc: 200_000,
        dataAgeSec: 6,
        isDataStale: false,
        isBullTrapPattern: false,
      };
      realizedOutcome = "POOL_HEALTHY";
      outcomeSummary = "Borrower repaid smoothly and pool stayed 100% solvent. Refusing panic withdrawal preserved yield.";
    }

    // 1. Fantastic Four independently deliberate on their own signals
    const { providerName, votes } = await deliberateFantasticFour(this.agents, ctx, llmProvider);

    // 2. Commit all 4 agents' reasoning & predictions to HCS BEFORE outcome is known
    const commitHcs = await publishToHcs("PRE_OUTCOME_COMMIT", {
      roundId,
      scenario,
      proposal: { type: ctx.proposalType, amountUsdc: ctx.proposalAmountUsdc },
      votes: votes.map((v) => ({
        agent: v.agentId,
        weight: v.weightAtVote,
        decision: v.decision,
        prediction: v.prediction,
        reasoning: v.reasoning,
      })),
    });

    // 3. Collect independent signatures from active agents who voted SIGN -> Scheduled Transaction
    const signingAgents = this.agents.filter((a) =>
      votes.some((v) => v.agentId === a.id && v.eligibleToSign && v.decision === "SIGN")
    );

    const scheduledTx = await this.engine.scheduleAndExecute({
      deployment,
      treasurySigner: treasury,
      proposalType: ctx.proposalType,
      amountUsdc: ctx.proposalAmountUsdc,
      memoHash: commitHcs.hash,
      signingAgents,
    });

    // 4. Objective outcome settles -> score pre-committed calls & slash wrong agents' weights
    const { updatedAgents, deltas, newlyEvicted } = scoreAndSlashWeights(
      ctx,
      votes,
      this.agents,
      realizedOutcome
    );

    // 5. If any agent dropped below EVICTION_WEIGHT_FLOOR (0.50), evict its key from Hedera KeyList!
    if (newlyEvicted.length > 0) {
      const remainingActive = updatedAgents.filter((a) => a.status === "active");
      const evictionTxId = await this.engine.evictKeyOnHedera(remainingActive);
      for (const d of deltas) {
        if (d.evictedNow) d.evictionTxId = evictionTxId;
      }
    }

    this.agents = updatedAgents;

    // 6. Publish post-outcome settlement & updated weights to HCS
    const settlementHcs = await publishToHcs("POST_OUTCOME_SETTLEMENT", {
      roundId,
      commitHash: commitHcs.hash,
      realizedOutcome,
      scheduledStatus: scheduledTx.status,
      weightDeltas: deltas,
    });

    const [usdcBal, assetBal, poolDep, poolCash, spot] = await Promise.all([
      usdc.balanceOf(treasury.address),
      asset.balanceOf(treasury.address),
      pool.deposits(treasury.address),
      pool.availableCash(),
      amm.spotPrice8Dec(),
    ]);

    const result: RoundResult = {
      roundId,
      scenario,
      timestamp: new Date().toISOString(),
      provider: providerName,
      context: ctx,
      votes,
      commitHcs,
      scheduledTx,
      realizedOutcome,
      outcomeSummary,
      weightDeltas: deltas,
      settlementHcs,
      agentsAfter: this.agents.map((a) => ({ ...a })),
      treasuryAfter: {
        usdcBalance: Number(ethers.formatUnits(usdcBal, 6)),
        assetBalance: Math.round(Number(ethers.formatUnits(assetBal, 18)) * 100) / 100,
        poolDeposit: Number(ethers.formatUnits(poolDep, 6)),
        poolCash: Number(ethers.formatUnits(poolCash, 6)),
        ammSpotPriceUsd: Math.round(Number(ethers.formatUnits(spot, 8)) * 100) / 100,
      },
    };

    this.history.unshift(result);
    if (this.history.length > 20) this.history.pop();
    return result;
  }
}
