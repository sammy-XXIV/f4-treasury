import * as dotenv from "dotenv";
import { z } from "zod";
import { AgentId, AgentProfile, AgentVote, MarketContext } from "./types";

dotenv.config();

export const AgentVoteSchema = z.object({
  decision: z.enum(["SIGN", "REFUSE"]),
  confidence: z.number().min(0).max(1),
  prediction: z.string().min(1),
  reasoning: z.string().min(1),
});

export interface LLMProvider {
  name: string;
  completeJson(agent: AgentId, systemPrompt: string, input: Record<string, unknown>): Promise<string>;
}

const ACTION_GLOSSARY = `Action meanings:
- RESCUE_WITHDRAW: pulls OUR treasury's own deposited USDC out of LendingPool back into our safe treasury wallet before an attacker drains remaining pool cash to $0.
- TRADE_BUY: swaps our liquid USDC for mHBARX on SimpleAMM.`;

const PROMPTS: Record<AgentId, string> = {
  johnny: `You are Johnny Storm (Momentum & Price Scout) on a 4-agent Hedera DeFi treasury.
${ACTION_GLOSSARY}
You ONLY see price momentum, volume spikes, and recent pool cash drops. You SIGN TRADE_BUY on strong price/volume surges, and SIGN RESCUE_WITHDRAW when pool cash drops sharply (>=30%).
Keep prediction <= 12 words and reasoning <= 2 concise sentences.
Return ONLY raw valid JSON (no markdown): {"decision":"SIGN"|"REFUSE","confidence":0..1,"prediction":"...","reasoning":"..."}`,

  reed: `You are Reed Richards (Oracle & Liquidity Analyst) on a 4-agent Hedera DeFi treasury.
${ACTION_GLOSSARY}
You analyze oracle vs AMM spot price deviation, borrower insolvency, and pool cash drain.
- On RESCUE_WITHDRAW: if oracle deviates >=30% from AMM AND borrower is insolvent at real market price, this is an active oracle exploit draining the pool — SIGN immediately to save our USDC. If prices agree and borrower is solvent, REFUSE.
- On TRADE_BUY: SIGN when AMM spot aligns with oracle (<=5% spread); REFUSE overextended pumps.
Keep prediction <= 12 words and reasoning <= 2 concise sentences.
Return ONLY raw valid JSON (no markdown): {"decision":"SIGN"|"REFUSE","confidence":0..1,"prediction":"...","reasoning":"..."}`,

  sue: `You are Sue Storm (Treasury & Risk Allocator) on a 4-agent Hedera DeFi treasury.
${ACTION_GLOSSARY}
You protect capital: check treasury USDC balance, pool deposit, cash drop %, and trade sizing.
- On RESCUE_WITHDRAW: SIGN when pool cash drops >=30% alongside oracle dislocation to rescue our deposit back to our wallet. REFUSE calm/healthy borrows.
- On TRADE_BUY: SIGN well-sized trades (<=35% of liquid USDC) with clean pricing; REFUSE oversized or dislocated buys.
Keep prediction <= 12 words and reasoning <= 2 concise sentences.
Return ONLY raw valid JSON (no markdown): {"decision":"SIGN"|"REFUSE","confidence":0..1,"prediction":"...","reasoning":"..."}`,

  ben: `You are Ben Grimm (Contrarian Skeptic) on a 4-agent Hedera DeFi treasury.
${ACTION_GLOSSARY}
You are skeptical by default. Check AMM depth, data staleness, and trap exhaustion.
- On RESCUE_WITHDRAW: SIGN when there is undeniable evidence of an exploit (huge oracle deviation >=30% AND heavy pool cash drain >=35% with fresh data) so we don't get left with $0. REFUSE stale or normal borrows.
- On TRADE_BUY: REFUSE thin liquidity, stale feeds, or bull-trap patterns; SIGN deep (>=4x trade size) clean setups.
Keep prediction <= 12 words and reasoning <= 2 concise sentences.
Return ONLY raw valid JSON (no markdown): {"decision":"SIGN"|"REFUSE","confidence":0..1,"prediction":"...","reasoning":"..."}`,
};

function sliceInputForAgent(agent: AgentId, ctx: MarketContext): Record<string, unknown> {
  const base = {
    proposalType: ctx.proposalType,
    proposalAmountUsdc: ctx.proposalAmountUsdc,
  };
  if (agent === "johnny") {
    return {
      ...base,
      ammSpotPriceUsd: ctx.ammSpotPriceUsd,
      priceChangePct: ctx.priceChangePct,
      volumeSpikeX: ctx.volumeSpikeX,
      poolCashDropPct: ctx.poolCashDropPct,
    };
  }
  if (agent === "reed") {
    return {
      ...base,
      ammSpotPriceUsd: ctx.ammSpotPriceUsd,
      oraclePriceUsd: ctx.oraclePriceUsd,
      oracleDeviationPct: ctx.oracleDeviationPct,
      poolCashUsdc: ctx.poolCashUsdc,
      poolCashDropPct: ctx.poolCashDropPct,
      borrowerInsolvent: ctx.borrowerInsolvent,
    };
  }
  if (agent === "sue") {
    return {
      ...base,
      treasuryUsdcBalance: ctx.treasuryUsdcBalance,
      treasuryAssetBalance: ctx.treasuryAssetBalance,
      treasuryPoolDeposit: ctx.treasuryPoolDeposit,
      poolCashUsdc: ctx.poolCashUsdc,
      poolCashDropPct: ctx.poolCashDropPct,
      oracleDeviationPct: ctx.oracleDeviationPct,
    };
  }
  return {
    ...base,
    ammDepthUsdc: ctx.ammDepthUsdc,
    dataAgeSec: ctx.dataAgeSec,
    isDataStale: ctx.isDataStale,
    isBullTrapPattern: ctx.isBullTrapPattern,
    oracleDeviationPct: ctx.oracleDeviationPct,
    poolCashDropPct: ctx.poolCashDropPct,
  };
}

function extractJson(text: string): string {
  const t = text.trim();
  if (t.startsWith("{") && t.endsWith("}")) return t;
  const first = t.indexOf("{");
  const last = t.lastIndexOf("}");
  return first !== -1 && last > first ? t.slice(first, last + 1) : t;
}

/**
 * Distinct per-agent numeric evaluator used when LLM_API_KEY is unset (or LLM_PROVIDER=mock).
 * Each agent genuinely uses ONLY its own input slice, creating natural disagreement.
 */
export class DistinctOfflineProvider implements LLMProvider {
  name = "offline-distinct (no LLM_API_KEY set)";

  async completeJson(agent: AgentId, _sys: string, input: Record<string, any>): Promise<string> {
    const type = input.proposalType as MarketContext["proposalType"];

    if (agent === "johnny") {
      // Johnny chases momentum & big moves (can get fooled by bull traps!)
      if (type === "TRADE_BUY") {
        const hot = input.priceChangePct >= 10 || input.volumeSpikeX >= 2.0;
        return JSON.stringify({
          decision: hot ? "SIGN" : "REFUSE",
          confidence: hot ? 0.86 : 0.4,
          prediction: hot ? "Upward breakout continues higher" : "Weak momentum, sideways drift",
          reasoning: hot
            ? `Price surged +${input.priceChangePct}% on ${input.volumeSpikeX}x volume — strong breakout momentum.`
            : `Only ${input.priceChangePct}% move with ${input.volumeSpikeX}x volume — no momentum edge.`,
        });
      }
      const panic = input.poolCashDropPct >= 25;
      return JSON.stringify({
        decision: panic ? "SIGN" : "REFUSE",
        confidence: panic ? 0.82 : 0.45,
        prediction: panic ? "Pool cash drain will accelerate" : "Pool outflows look routine",
        reasoning: panic
          ? `Pool cash fell ${input.poolCashDropPct}% rapidly — signaling immediate exit.`
          : `Cash drop (${input.poolCashDropPct}%) is below breakout alert level.`,
      });
    }

    if (agent === "reed") {
      if (type === "RESCUE_WITHDRAW") {
        const exploit = Math.abs(input.oracleDeviationPct) >= 30 && input.borrowerInsolvent;
        return JSON.stringify({
          decision: exploit ? "SIGN" : "REFUSE",
          confidence: exploit ? 0.94 : 0.85,
          prediction: exploit ? "Oracle inflation drain will exhaust pool cash" : "Borrow is solvent; pool remains healthy",
          reasoning: exploit
            ? `Oracle ($${input.oraclePriceUsd}) deviates ${input.oracleDeviationPct}% above AMM ($${input.ammSpotPriceUsd}) and borrower is insolvent at real market price.`
            : `Oracle ($${input.oraclePriceUsd}) aligns with AMM ($${input.ammSpotPriceUsd}) and borrower is solvent.`,
        });
      }
      const aligned = Math.abs(input.oracleDeviationPct) <= 5 && input.ammSpotPriceUsd <= input.oraclePriceUsd;
      return JSON.stringify({
        decision: aligned ? "SIGN" : "REFUSE",
        confidence: aligned ? 0.78 : 0.81,
        prediction: aligned ? "Fundamentals support fair-value accumulation" : "AMM spot is stretched above fair oracle value",
        reasoning: aligned
          ? `AMM spot ($${input.ammSpotPriceUsd}) trades at/below oracle ($${input.oraclePriceUsd}) with ${input.oracleDeviationPct}% spread.`
          : `AMM spot ($${input.ammSpotPriceUsd}) is overextended vs oracle ($${input.oraclePriceUsd}) (${input.oracleDeviationPct}% spread).`,
      });
    }

    if (agent === "sue") {
      if (type === "RESCUE_WITHDRAW") {
        const atRisk = input.poolCashDropPct >= 30 && Math.abs(input.oracleDeviationPct) >= 25;
        return JSON.stringify({
          decision: atRisk ? "SIGN" : "REFUSE",
          confidence: atRisk ? 0.91 : 0.8,
          prediction: atRisk ? "Leaving deposit in pool risks unrecoverable shortfall" : "Treasury deposit remains well-buffered",
          reasoning: atRisk
            ? `Pool cash dropped ${input.poolCashDropPct}% with ${input.oracleDeviationPct}% oracle dislocation; protecting our $${input.treasuryPoolDeposit} deposit.`
            : `Pool cash ($${input.poolCashUsdc}) and ${input.oracleDeviationPct}% spread do not justify exiting yield.`,
        });
      }
      const sizedOk =
        input.proposalAmountUsdc <= input.treasuryUsdcBalance * 0.4 &&
        Math.abs(input.oracleDeviationPct) <= 5;
      return JSON.stringify({
        decision: sizedOk ? "SIGN" : "REFUSE",
        confidence: sizedOk ? 0.74 : 0.79,
        prediction: sizedOk ? "Position size keeps treasury risk bounded" : "Poor risk/reward relative to treasury capital",
        reasoning: sizedOk
          ? `Trade ($${input.proposalAmountUsdc}) is within 40% of liquid USDC ($${input.treasuryUsdcBalance}) with clean pricing.`
          : `Refusing allocation: size or ${input.oracleDeviationPct}% price dislocation violates treasury risk limits.`,
      });
    }

    // ben (Contrarian Skeptic)
    if (input.isDataStale) {
      return JSON.stringify({
        decision: "REFUSE",
        confidence: 0.9,
        prediction: "Acting on stale data risks a false move",
        reasoning: `Data is stale (${input.dataAgeSec}s old). Refusing to sign until fresh quotes arrive.`,
      });
    }
    if (type === "RESCUE_WITHDRAW") {
      const undeniable = Math.abs(input.oracleDeviationPct) >= 30 && input.poolCashDropPct >= 35;
      return JSON.stringify({
        decision: undeniable ? "SIGN" : "REFUSE",
        confidence: undeniable ? 0.88 : 0.82,
        prediction: undeniable ? "Confirmed pool drain requires rescue" : "No hard proof of exploit",
        reasoning: undeniable
          ? `Undeniable ${input.oracleDeviationPct}% oracle spread and ${input.poolCashDropPct}% cash drop — co-signing rescue.`
          : `Not convinced: ${input.oracleDeviationPct}% spread / ${input.poolCashDropPct}% drop looks like normal market noise.`,
      });
    }
    const clean = !input.isBullTrapPattern && input.ammDepthUsdc >= input.proposalAmountUsdc * 4;
    return JSON.stringify({
      decision: clean ? "SIGN" : "REFUSE",
      confidence: clean ? 0.72 : 0.89,
      prediction: clean ? "Deep liquidity supports clean entry" : "Thin liquidity / bull-trap exhaustion will reverse",
      reasoning: clean
        ? `Deep AMM liquidity ($${input.ammDepthUsdc}) and no trap exhaustion — approving.`
        : `Refusing: ${input.isBullTrapPattern ? "classic bull-trap exhaustion" : "thin AMM depth ($" + input.ammDepthUsdc + ")"}.`,
    });
  }
}

export function createLLMProvider(): LLMProvider {
  const provider = (process.env.LLM_PROVIDER || "openai").toLowerCase();
  const apiKey = process.env.LLM_API_KEY || "";
  if (provider === "mock" || !apiKey) return new DistinctOfflineProvider();

  if (provider === "anthropic") {
    const model = process.env.LLM_MODEL || "claude-3-5-haiku-latest";
    return {
      name: `anthropic (${model})`,
      async completeJson(_agent, systemPrompt, input) {
        const res = await fetch("https://api.anthropic.com/v1/messages", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-api-key": apiKey,
            "anthropic-version": "2023-06-01",
          },
          body: JSON.stringify({
            model,
            max_tokens: 512,
            temperature: 0,
            system: systemPrompt,
            messages: [{ role: "user", content: JSON.stringify(input, null, 2) }],
          }),
        });
        if (!res.ok) throw new Error(`Anthropic HTTP ${res.status}`);
        const data: any = await res.json();
        return extractJson(String(data?.content?.[0]?.text || "{}"));
      },
    };
  }

  if (provider === "gemini") {
    const model = process.env.LLM_MODEL || "gemini-2.5-flash";
    return {
      name: `gemini (${model})`,
      async completeJson(_agent, systemPrompt, input) {
        const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`;
        const res = await fetch(url, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            systemInstruction: { parts: [{ text: systemPrompt }] },
            contents: [{ role: "user", parts: [{ text: JSON.stringify(input, null, 2) }] }],
            generationConfig: { temperature: 0, responseMimeType: "application/json" },
          }),
        });
        if (!res.ok) throw new Error(`Gemini HTTP ${res.status}`);
        const data: any = await res.json();
        return extractJson(String(data?.candidates?.[0]?.content?.parts?.[0]?.text || "{}"));
      },
    };
  }

  const baseUrl = (process.env.LLM_BASE_URL || "https://api.openai.com/v1").replace(/\/$/, "");
  const defaultModel = process.env.LLM_MODEL || "gpt-4o-mini";
  const isOrbio = baseUrl.includes("orbio.so");

  const agentModelMap: Record<AgentId, string> = {
    johnny: process.env.JOHNNY_MODEL || (isOrbio ? "orbio/deepseek-v4.1-flash-uncensored" : defaultModel),
    reed: process.env.REED_MODEL || (isOrbio ? "anthropic/claude-fable-5.2" : defaultModel),
    sue: process.env.SUE_MODEL || (isOrbio ? "openai/gpt-6.2-astra" : defaultModel),
    ben: process.env.BEN_MODEL || (isOrbio ? "google/gemini-4-neon" : defaultModel),
  };

  return {
    name: isOrbio
      ? "multi-model (DeepSeek v4.1 · Claude Fable 5.2 · GPT-6.2 Astra · Gemini 4 Neon)"
      : `${provider} (${defaultModel})`,
    async completeJson(agent, systemPrompt, input) {
      const model = agentModelMap[agent];
      const body: Record<string, unknown> = {
        model,
        temperature: 0,
        max_tokens: 1024,
        messages: [
          { role: "system", content: systemPrompt },
          { role: "user", content: JSON.stringify(input, null, 2) },
        ],
      };
      if (provider === "openai") {
        body.response_format = { type: "json_object" };
      }
      const res = await fetch(`${baseUrl}/chat/completions`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
        body: JSON.stringify(body),
      });
      if (!res.ok) throw new Error(`LLM HTTP ${res.status}`);
      const data: any = await res.json();
      return extractJson(String(data?.choices?.[0]?.message?.content || "{}"));
    },
  };
}

export async function deliberateFantasticFour(
  agents: AgentProfile[],
  ctx: MarketContext,
  provider: LLMProvider = createLLMProvider()
): Promise<{ providerName: string; votes: AgentVote[] }> {
  const votes: AgentVote[] = [];

  for (const agent of agents) {
    const input = sliceInputForAgent(agent.id, ctx);
    let decision: "SIGN" | "REFUSE" = "REFUSE";
    let confidence = 0;
    let prediction = "Invalid output — fail-closed refuse";
    let reasoning = "Agent failed schema validation; treated as REFUSE.";

    try {
      const raw = await provider.completeJson(agent.id, PROMPTS[agent.id], input);
      const parsed = AgentVoteSchema.safeParse(JSON.parse(raw));
      if (parsed.success) {
        decision = parsed.data.decision;
        confidence = parsed.data.confidence;
        prediction = parsed.data.prediction;
        reasoning = parsed.data.reasoning;
      }
    } catch (err: any) {
      reasoning = `LLM error (${err?.message || "unknown"}); fail-closed REFUSE.`;
    }

    votes.push({
      agentId: agent.id,
      agentName: agent.name,
      role: agent.role,
      weightAtVote: agent.weight,
      eligibleToSign: agent.status === "active",
      decision: agent.status === "active" ? decision : "REFUSE",
      confidence,
      prediction,
      reasoning:
        agent.status === "evicted"
          ? `[EVICTED — weight ${agent.weight} < 0.50] Key removed from Hedera KeyList. Original view: ${reasoning}`
          : reasoning,
    });
  }

  return { providerName: provider.name, votes };
}
