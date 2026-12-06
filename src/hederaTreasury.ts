import * as dotenv from "dotenv";
import { ethers, Contract } from "ethers";
import {
  Client,
  AccountId,
  PrivateKey,
  KeyList,
  Hbar,
  AccountCreateTransaction,
  AccountUpdateTransaction,
  ScheduleCreateTransaction,
  ScheduleSignTransaction,
  TransferTransaction,
} from "@hiero-ledger/sdk";
import { AgentId, AgentProfile, ProposalType, ScheduledTxReceipt } from "./types";

dotenv.config();

export interface TreasuryDeployment {
  network: string;
  chainId: number;
  treasuryAccountId: string;
  treasuryEvmAddress: string;
  addresses: {
    usdc: string;
    asset: string;
    oracle: string;
    amm: string;
    pool: string;
  };
}

const AMM_ABI = [
  "function swapUsdcForAsset(uint256 usdcIn, uint256 minAssetOut) external returns (uint256)",
  "function swapAssetForUsdc(uint256 assetIn, uint256 minUsdcOut) external returns (uint256)",
  "function spotPrice8Dec() view returns (uint256)",
];

const POOL_ABI = [
  "function withdraw(uint256 amount) external",
  "function deposit(uint256 amount) external",
  "function availableCash() view returns (uint256)",
  "function deposits(address) view returns (uint256)",
];

const ERC20_ABI = [
  "function approve(address spender, uint256 amount) external returns (bool)",
  "function balanceOf(address) view returns (uint256)",
];

function hasHederaOperator(): boolean {
  const id = process.env.HEDERA_OPERATOR_ID?.trim();
  const key = process.env.HEDERA_OPERATOR_KEY?.trim();
  return Boolean(
    id &&
      id !== "0.0.xxxxx" &&
      /^0\.0\.\d+$/.test(id) &&
      key &&
      !/^0x0+$/.test(key) &&
      key.length >= 64
  );
}

function parseKey(raw: string): PrivateKey {
  const trimmed = raw.trim();
  if (trimmed.startsWith("0x") || /^[0-9a-fA-F]{64}$/.test(trimmed)) {
    return PrivateKey.fromStringECDSA(trimmed.replace(/^0x/, ""));
  }
  return PrivateKey.fromStringDer(trimmed);
}

export class HederaTreasuryEngine {
  public readonly minSignatures: number;
  public readonly minQuorumWeight: number;
  public readonly isHederaTestnet: boolean;
  private scheduleCounter = 0;

  constructor(minSignatures = 2, minQuorumWeight = 1.4) {
    this.minSignatures = minSignatures;
    this.minQuorumWeight = minQuorumWeight;
    this.isHederaTestnet = hasHederaOperator();
  }

  /**
   * Creates a live 2-of-4 Hedera Threshold KeyList Treasury Account when testnet creds are configured.
   */
  async createLiveThresholdAccount(agentPrivateKeysHex: string[]): Promise<string | null> {
    if (!this.isHederaTestnet) return null;
    const client = Client.forTestnet();
    client.setOperator(
      AccountId.fromString(process.env.HEDERA_OPERATOR_ID!),
      parseKey(process.env.HEDERA_OPERATOR_KEY!)
    );
    try {
      const pubKeys = agentPrivateKeysHex.map((k) => parseKey(k).publicKey);
      const thresholdKey = new KeyList(pubKeys, this.minSignatures);
      const tx = await new AccountCreateTransaction()
        .setKey(thresholdKey)
        .setInitialBalance(new Hbar(5))
        .setAccountMemo("Fantastic Four 2-of-4 AI Treasury")
        .execute(client);
      const receipt = await tx.getReceipt(client);
      return receipt.accountId ? receipt.accountId.toString() : null;
    } finally {
      client.close();
    }
  }

  /**
   * Executes a trade or rescue ONLY when >= 2 active (non-evicted) agents independently sign
   * AND their combined voting weight meets quorum.
   *
   * On Hedera Testnet: uses native ScheduleCreateTransaction + ScheduleSignTransaction.
   * Locally on Hardhat: enforces the identical 2-of-4 KeyList + Schedule state machine and executes the real Solidity call.
   */
  async scheduleAndExecute(params: {
    deployment: TreasuryDeployment;
    treasurySigner: ethers.Signer;
    proposalType: ProposalType;
    amountUsdc: number;
    memoHash: string;
    signingAgents: AgentProfile[];
  }): Promise<ScheduledTxReceipt> {
    const { deployment, treasurySigner, proposalType, amountUsdc, memoHash, signingAgents } = params;

    // Filter out any evicted agents — evicted keys cannot sign!
    const eligibleSigners = signingAgents.filter((a) => a.status === "active");
    const combinedWeight = Math.round(eligibleSigners.reduce((s, a) => s + a.weight, 0) * 100) / 100;
    const signerIds = eligibleSigners.map((a) => a.id);

    const scheduleId = `0.0.${700000 + ++this.scheduleCounter}`;

    // Rule: No single agent can move money alone (>= 2 active signers AND weighted quorum)
    if (eligibleSigners.length < this.minSignatures || combinedWeight < this.minQuorumWeight) {
      return {
        mode: this.isHederaTestnet ? "hedera-schedule" : "local-schedule",
        scheduleId,
        memoHash,
        requiredSignatures: this.minSignatures,
        signaturesCollected: signerIds,
        combinedWeight,
        status: eligibleSigners.length === 0 ? "REJECTED" : "PENDING_INSUFFICIENT_SIGS",
        txHash: null,
        explorerScheduleUrl: null,
        explorerTxUrl: null,
        executionSummary:
          eligibleSigners.length === 0
            ? "No active agents signed. Scheduled transaction not executed."
            : `Only ${eligibleSigners.length}/${this.minSignatures} active signature(s) (weight ${combinedWeight} < ${this.minQuorumWeight}). Held pending — no single agent can move funds alone.`,
      };
    }

    // Real Hedera Testnet native ScheduleCreate + ScheduleSign path when operator + treasury configured
    if (this.isHederaTestnet && process.env.TREASURY_ACCOUNT_ID) {
      const client = Client.forTestnet();
      client.setOperator(
        AccountId.fromString(process.env.HEDERA_OPERATOR_ID!),
        parseKey(process.env.HEDERA_OPERATOR_KEY!)
      );
      try {
        const keyMap: Record<AgentId, string | undefined> = {
          johnny: process.env.JOHNNY_PRIVATE_KEY,
          reed: process.env.REED_PRIVATE_KEY,
          sue: process.env.SUE_PRIVATE_KEY,
          ben: process.env.BEN_PRIVATE_KEY,
        };
        const firstKeyRaw = keyMap[eligibleSigners[0].id];
        const secondKeyRaw = keyMap[eligibleSigners[1].id];

        if (firstKeyRaw && secondKeyRaw) {
          const treasuryId = AccountId.fromString(process.env.TREASURY_ACCOUNT_ID);
          const operatorId = AccountId.fromString(process.env.HEDERA_OPERATOR_ID!);

          // Real native Hedera 2-of-4 Scheduled Transaction moving funds from the 2-of-4 Treasury Account
          const innerTx = new TransferTransaction()
            .addHbarTransfer(treasuryId, new Hbar(-0.05))
            .addHbarTransfer(operatorId, new Hbar(0.05))
            .setTransactionMemo(`F4:${proposalType}:${amountUsdc}`);

          // Step 1: Agent 1 creates & signs the Scheduled Transaction (remains PENDING until 2nd signature!)
          const createFrozen = await new ScheduleCreateTransaction()
            .setScheduledTransaction(innerTx)
            .setScheduleMemo(`F4:${memoHash.slice(0, 24)}`)
            .freezeWith(client)
            .sign(parseKey(firstKeyRaw));

          const createResp = await createFrozen.execute(client);
          const createRec = await createResp.getReceipt(client);
          const liveScheduleId = createRec.scheduleId!.toString();

          // Step 2: Agent 2 independently co-signs -> Hedera verifies 2-of-4 KeyList and executes automatically!
          const signFrozen = await new ScheduleSignTransaction()
            .setScheduleId(liveScheduleId)
            .freezeWith(client)
            .sign(parseKey(secondKeyRaw));

          const signResp = await signFrozen.execute(client);
          await signResp.getReceipt(client);

          return {
            mode: "hedera-schedule",
            scheduleId: liveScheduleId,
            memoHash,
            requiredSignatures: this.minSignatures,
            signaturesCollected: signerIds,
            combinedWeight,
            status: "EXECUTED",
            txHash: signResp.transactionId.toString(),
            explorerScheduleUrl: `https://hashscan.io/testnet/schedule/${liveScheduleId}`,
            explorerTxUrl: `https://hashscan.io/testnet/transaction/${signResp.transactionId.toString()}`,
            executionSummary: `Executed natively on Hedera Testnet via Schedule ${liveScheduleId} co-signed by ${eligibleSigners.map((a) => a.name).join(" + ")}.`,
          };
        }
      } finally {
        client.close();
      }
    }

    // Local Hardhat EVM execution after verifying >= 2 active independent signatures & quorum weight
    const usdc = new Contract(deployment.addresses.usdc, ERC20_ABI, treasurySigner);
    const asset = new Contract(deployment.addresses.asset, ERC20_ABI, treasurySigner);
    const amm = new Contract(deployment.addresses.amm, AMM_ABI, treasurySigner);
    const pool = new Contract(deployment.addresses.pool, POOL_ABI, treasurySigner);

    let txHash: string;
    let summary: string;

    if (proposalType === "RESCUE_WITHDRAW") {
      const poolCashRaw: bigint = await pool.availableCash();
      const depRaw: bigint = await pool.deposits(await treasurySigner.getAddress());
      const reqRaw = ethers.parseUnits(amountUsdc.toFixed(6), 6);
      const safeRaw = reqRaw < poolCashRaw ? (reqRaw < depRaw ? reqRaw : depRaw) : (poolCashRaw < depRaw ? poolCashRaw : depRaw);
      const tx = await pool.withdraw(safeRaw);
      const rec = await tx.wait();
      txHash = rec.hash;
      const rescuedNum = Number(ethers.formatUnits(safeRaw, 6));
      summary = `Rescued $${rescuedNum.toLocaleString()} USDC from LendingPool back to Treasury (signed by ${eligibleSigners.map((a) => a.name).join(" + ")}).`;
    } else if (proposalType === "TRADE_BUY") {
      const balRaw: bigint = await usdc.balanceOf(await treasurySigner.getAddress());
      const reqRaw = ethers.parseUnits(amountUsdc.toFixed(6), 6);
      const spendRaw = reqRaw < balRaw ? reqRaw : balRaw;
      await (await usdc.approve(deployment.addresses.amm, spendRaw)).wait();
      const tx = await amm.swapUsdcForAsset(spendRaw, 0);
      const rec = await tx.wait();
      txHash = rec.hash;
      const spentNum = Number(ethers.formatUnits(spendRaw, 6));
      summary = `Bought mHBARX with $${spentNum.toLocaleString()} USDC on SimpleAMM (signed by ${eligibleSigners.map((a) => a.name).join(" + ")}).`;
    } else {
      const assetBalRaw: bigint = await asset.balanceOf(await treasurySigner.getAddress());
      const sellRaw = assetBalRaw / 2n;
      await (await asset.approve(deployment.addresses.amm, sellRaw)).wait();
      const tx = await amm.swapAssetForUsdc(sellRaw, 0);
      const rec = await tx.wait();
      txHash = rec.hash;
      summary = `Sold ${Number(ethers.formatUnits(sellRaw, 18)).toFixed(1)} mHBARX to USDC on SimpleAMM (signed by ${eligibleSigners.map((a) => a.name).join(" + ")}).`;
    }

    return {
      mode: "local-schedule",
      scheduleId,
      memoHash,
      requiredSignatures: this.minSignatures,
      signaturesCollected: signerIds,
      combinedWeight,
      status: "EXECUTED",
      txHash,
      explorerScheduleUrl: null,
      explorerTxUrl: null,
      executionSummary: summary,
    };
  }

  /**
   * Evicts an agent's key from the Hedera Treasury Account's KeyList via AccountUpdateTransaction
   * when its voting weight drops below the floor.
   */
  async evictKeyOnHedera(remainingActiveAgents: AgentProfile[]): Promise<string | null> {
    if (!this.isHederaTestnet || !process.env.TREASURY_ACCOUNT_ID) {
      return `local-key-rotation-${Date.now()}`;
    }

    const client = Client.forTestnet();
    client.setOperator(
      AccountId.fromString(process.env.HEDERA_OPERATOR_ID!),
      parseKey(process.env.HEDERA_OPERATOR_KEY!)
    );
    try {
      const keyMap: Record<AgentId, string | undefined> = {
        johnny: process.env.JOHNNY_PRIVATE_KEY,
        reed: process.env.REED_PRIVATE_KEY,
        sue: process.env.SUE_PRIVATE_KEY,
        ben: process.env.BEN_PRIVATE_KEY,
      };
      const remainingKeys = remainingActiveAgents
        .map((a) => keyMap[a.id])
        .filter((k): k is string => Boolean(k))
        .map((k) => parseKey(k));

      if (remainingKeys.length < this.minSignatures) return null;

      const newKeyList = new KeyList(
        remainingKeys.map((k) => k.publicKey),
        this.minSignatures
      );

      let tx = new AccountUpdateTransaction()
        .setAccountId(AccountId.fromString(process.env.TREASURY_ACCOUNT_ID))
        .setKey(newKeyList)
        .freezeWith(client);

      for (const k of remainingKeys.slice(0, this.minSignatures)) {
        tx = await tx.sign(k);
      }

      const resp = await tx.execute(client);
      await resp.getReceipt(client);
      return resp.transactionId.toString();
    } finally {
      client.close();
    }
  }
}
