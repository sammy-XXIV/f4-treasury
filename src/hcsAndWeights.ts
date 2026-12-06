import * as fs from "fs";
import * as path from "path";
import * as dotenv from "dotenv";
import { ethers } from "ethers";
import {
  Client,
  AccountId,
  PrivateKey,
  TopicCreateTransaction,
  TopicMessageSubmitTransaction,
} from "@hiero-ledger/sdk";
import {
  AgentProfile,
  AgentVote,
  HcsRecordReceipt,
  MarketContext,
  RealizedOutcome,
  WeightDelta,
} from "./types";

dotenv.config();

const WEIGHT_REWARD = Number(process.env.WEIGHT_REWARD_STEP || 0.1);
const WEIGHT_SLASH = Number(process.env.WEIGHT_SLASH_STEP || 0.3);
const EVICTION_FLOOR = Number(process.env.EVICTION_WEIGHT_FLOOR || 0.5);

const round2 = (n: number) => Math.round(n * 100) / 100;

function parseKey(raw: string): PrivateKey {
  const trimmed = raw.trim();
  if (trimmed.startsWith("0x") || /^[0-9a-fA-F]{64}$/.test(trimmed)) {
    return PrivateKey.fromStringECDSA(trimmed.replace(/^0x/, ""));
  }
  return PrivateKey.fromStringDer(trimmed);
}

export async function publishToHcs(
  phase: HcsRecordReceipt["phase"],
  payloadObj: Record<string, unknown>
): Promise<HcsRecordReceipt> {
  const payload = JSON.stringify({ phase, timestamp: new Date().toISOString(), ...payloadObj });
  const hash = ethers.keccak256(ethers.toUtf8Bytes(payload));

  const operatorId = process.env.HEDERA_OPERATOR_ID?.trim();
  const operatorKey = process.env.HEDERA_OPERATOR_KEY?.trim();
  const hasRealHedera =
    Boolean(operatorId && operatorId !== "0.0.xxxxx" && /^0\.0\.\d+$/.test(operatorId)) &&
    Boolean(operatorKey && !/^0x0+$/.test(operatorKey) && operatorKey.length >= 64);

  if (hasRealHedera && operatorId && operatorKey) {
    const client = Client.forTestnet();
    client.setOperator(AccountId.fromString(operatorId), parseKey(operatorKey));
    try {
      let topicId = process.env.HCS_TOPIC_ID?.trim();
      if (!topicId) {
        const createTx = await new TopicCreateTransaction()
          .setTopicMemo("Fantastic Four Treasury — Pre-Outcome HCS Reasoning & Weights")
          .execute(client);
        const rec = await createTx.getReceipt(client);
        topicId = rec.topicId!.toString();
      }
      const submitTx = await new TopicMessageSubmitTransaction()
        .setTopicId(topicId)
        .setMessage(payload)
        .execute(client);
      const rec = await submitTx.getReceipt(client);
      return {
        mode: "hedera-hcs",
        phase,
        topicId,
        sequenceNumber: Number(rec.topicSequenceNumber?.toString() ?? "0"),
        transactionId: submitTx.transactionId.toString(),
        hash,
        explorerUrl: `https://hashscan.io/testnet/topic/${topicId}`,
      };
    } finally {
      client.close();
    }
  }

  const dir = path.join(__dirname, "..", "deployments");
  fs.mkdirSync(dir, { recursive: true });
  const logFile = path.join(dir, "hcs-treasury.jsonl");
  const seq = fs.existsSync(logFile)
    ? fs.readFileSync(logFile, "utf8").split("\n").filter(Boolean).length + 1
    : 1;
  fs.appendFileSync(logFile, JSON.stringify({ seq, phase, hash, data: payloadObj }) + "\n");

  return {
    mode: "local-fallback",
    phase,
    topicId: "local-hcs",
    sequenceNumber: seq,
    transactionId: null,
    hash,
    explorerUrl: null,
  };
}

/**
 * Scores each agent's PRE-COMMITTED decision against the objective realized outcome:
 * - PROFITABLE_TRADE / POOL_EXPLOITED -> SIGN was right, REFUSE was wrong
 * - LOSS_TRAP_TRADE  / POOL_HEALTHY   -> REFUSE was right, SIGN was wrong
 *
 * Agents that are repeatedly wrong lose voting weight (-0.30).
 * Below EVICTION_FLOOR (0.50), the agent is evicted from the treasury KeyList.
 */
export function scoreAndSlashWeights(
  context: MarketContext,
  votes: AgentVote[],
  agents: AgentProfile[],
  realizedOutcome: RealizedOutcome
): { updatedAgents: AgentProfile[]; deltas: WeightDelta[]; newlyEvicted: AgentProfile[] } {
  const shouldHaveSigned =
    realizedOutcome === "PROFITABLE_TRADE" || realizedOutcome === "POOL_EXPLOITED";

  const deltas: WeightDelta[] = [];
  const newlyEvicted: AgentProfile[] = [];

  const updatedAgents = agents.map((agent) => {
    const vote = votes.find((v) => v.agentId === agent.id);
    if (!vote || agent.status === "evicted") {
      return { ...agent };
    }

    const wasCorrect = (vote.decision === "SIGN") === shouldHaveSigned;
    const oldWeight = agent.weight;
    const rawNewWeight = wasCorrect ? oldWeight + WEIGHT_REWARD : oldWeight - WEIGHT_SLASH;
    const newWeight = round2(Math.max(0.1, Math.min(1.5, rawNewWeight)));

    const evictedNow = newWeight < EVICTION_FLOOR;
    const next: AgentProfile = {
      ...agent,
      weight: newWeight,
      status: evictedNow ? "evicted" : "active",
      correctCalls: agent.correctCalls + (wasCorrect ? 1 : 0),
      wrongCalls: agent.wrongCalls + (wasCorrect ? 0 : 1),
    };

    if (evictedNow) newlyEvicted.push(next);

    deltas.push({
      agentId: agent.id,
      agentName: agent.name,
      wasCorrect,
      oldWeight,
      newWeight,
      evictedNow,
      evictionTxId: null,
    });

    return next;
  });

  return { updatedAgents, deltas, newlyEvicted };
}
