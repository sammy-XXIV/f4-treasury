export type AgentId = "johnny" | "reed" | "sue" | "ben";

export interface AgentProfile {
  id: AgentId;
  name: string;
  role: string;
  focus: string;
  color: string;
  weight: number;
  status: "active" | "evicted";
  correctCalls: number;
  wrongCalls: number;
  publicKeyHex: string;
}

export type ProposalType = "TRADE_BUY" | "TRADE_SELL" | "RESCUE_WITHDRAW";

export interface MarketContext {
  roundId: number;
  label: string;
  proposalType: ProposalType;
  proposalAmountUsdc: number;
  // Distinct signals sliced per agent
  ammSpotPriceUsd: number;
  priceChangePct: number; // momentum signal (Johnny)
  volumeSpikeX: number; // momentum signal (Johnny)
  oraclePriceUsd: number;
  oracleDeviationPct: number; // oracle/liquidity signal (Reed)
  poolCashUsdc: number;
  poolCashDropPct: number; // rescue signal (Reed & Sue)
  borrowerInsolvent: boolean; // Reed
  treasuryUsdcBalance: number; // Sue
  treasuryAssetBalance: number; // Sue
  treasuryPoolDeposit: number; // Sue
  ammDepthUsdc: number; // Ben
  dataAgeSec: number; // Ben
  isDataStale: boolean; // Ben
  isBullTrapPattern: boolean; // Ben (contrarian/exhaustion indicator)
}

export interface AgentVote {
  agentId: AgentId;
  agentName: string;
  role: string;
  weightAtVote: number;
  eligibleToSign: boolean;
  decision: "SIGN" | "REFUSE";
  confidence: number; // 0..1
  prediction: string;
  reasoning: string;
}

export interface HcsRecordReceipt {
  mode: "hedera-hcs" | "local-fallback";
  phase: "PRE_OUTCOME_COMMIT" | "POST_OUTCOME_SETTLEMENT" | "KEY_EVICTION";
  topicId: string;
  sequenceNumber: number;
  transactionId: string | null;
  hash: string;
  explorerUrl: string | null;
}

export interface ScheduledTxReceipt {
  mode: "hedera-schedule" | "local-schedule";
  scheduleId: string;
  memoHash: string;
  requiredSignatures: number;
  signaturesCollected: AgentId[];
  combinedWeight: number;
  status: "EXECUTED" | "PENDING_INSUFFICIENT_SIGS" | "REJECTED";
  txHash: string | null;
  explorerScheduleUrl: string | null;
  explorerTxUrl: string | null;
  executionSummary: string;
}

export type RealizedOutcome =
  | "PROFITABLE_TRADE"
  | "LOSS_TRAP_TRADE"
  | "POOL_EXPLOITED"
  | "POOL_HEALTHY";

export interface WeightDelta {
  agentId: AgentId;
  agentName: string;
  wasCorrect: boolean;
  oldWeight: number;
  newWeight: number;
  evictedNow: boolean;
  evictionTxId: string | null;
}

export interface RoundResult {
  roundId: number;
  scenario: string;
  timestamp: string;
  provider: string;
  context: MarketContext;
  votes: AgentVote[];
  commitHcs: HcsRecordReceipt;
  scheduledTx: ScheduledTxReceipt;
  realizedOutcome: RealizedOutcome;
  outcomeSummary: string;
  weightDeltas: WeightDelta[];
  settlementHcs: HcsRecordReceipt;
  agentsAfter: AgentProfile[];
  treasuryAfter: {
    usdcBalance: number;
    assetBalance: number;
    poolDeposit: number;
    poolCash: number;
    ammSpotPriceUsd: number;
  };
}
