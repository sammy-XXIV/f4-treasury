# F4 Treasury — 2-of-4 AI Multisig Treasury on Hedera

A DeFi treasury run by four independent AI agents (**Johnny Storm**, **Reed Richards**, **Sue Storm**, **Ben Grimm**) on **Hedera Testnet (Chain ID 296)**:

- **No single agent can move money alone:** Every trade (`SimpleAMM`) or pool rescue (`LendingPool`) is a **Hedera Scheduled Transaction** requiring at least **2 active agents** to independently co-sign.
- **Commit-before-outcome HCS audit trail:** All four agents publish their predictions, votes, and reasoning to a **Hedera Consensus Service (HCS)** topic *before* the market or pool outcome is known.
- **Meritocratic weight slashing & key eviction:** Agents whose pre-committed calls are right gain `+0.10` voting weight; wrong calls lose `-0.30`. Below the `0.50` floor, the agent is **evicted** from the treasury `KeyList` via `AccountUpdateTransaction` and can no longer co-sign future trades.

## Live Demo & Hedera Testnet Deployment (Chain ID 296)

- **Live App (Railway):** https://fantastic-four-production.up.railway.app (Console: https://fantastic-four-production.up.railway.app/app)
- **2-of-4 Treasury Account (`KeyList`):** https://hashscan.io/testnet/account/0.0.11763366
- **HCS Pre-Outcome & Settlement Topic:** https://hashscan.io/testnet/topic/0.0.11763367
- **Sample Executed 2-of-4 Scheduled Rescue:** https://hashscan.io/testnet/schedule/0.0.11763728
- **SimpleAMM Contract:** https://hashscan.io/testnet/contract/0x539972A4f2087D46baBbc322F73c9eF1E07F7c4f
- **LendingPool Contract:** https://hashscan.io/testnet/contract/0xC33aC45B6dF80BE339C0837E217Df5ac885F50aA

## Quickstart

```bash
npm install
npx hardhat test
npm run dashboard
```

Open:
- **Landing Page:** `http://127.0.0.1:3001/`
- **Live Treasury Console:** `http://127.0.0.1:3001/app`

### Hedera Testnet Mode
1. Copy `.env.example` to `.env` (never commit `.env`).
2. Add your funded Hedera Testnet ECDSA `HEDERA_OPERATOR_ID`, `HEDERA_OPERATOR_KEY`, and 4 separate agent ECDSA keys (`JOHNNY_PRIVATE_KEY`, `REED_PRIVATE_KEY`, `SUE_PRIVATE_KEY`, `BEN_PRIVATE_KEY`).
3. Add `LLM_PROVIDER` (`openai` | `anthropic` | `gemini` | `openai-compatible`) and `LLM_API_KEY`.
4. Run `npm run dashboard:testnet`.

## Architecture

| Layer | Implementation |
| --- | --- |
| DeFi Contracts | [SimpleAMM.sol](contracts/SimpleAMM.sol) (constant-product `mUSDC`/`mHBARX` swaps), [LendingPool.sol](contracts/LendingPool.sol) (deposits & emergency rescues), [MockOracle.sol](contracts/MockOracle.sol) |
| Hedera 2-of-4 Execution | [hederaTreasury.ts](src/hederaTreasury.ts) (`@hiero-ledger/sdk`: `KeyList`, `AccountCreateTransaction`, `ScheduleCreateTransaction`, `ScheduleSignTransaction`, `AccountUpdateTransaction`) |
| HCS & Weight Slashing | [hcsAndWeights.ts](src/hcsAndWeights.ts) (`TopicCreateTransaction`, `TopicMessageSubmitTransaction`, pre-outcome commit hash + post-outcome settlement & eviction below `0.50`) |
| Fantastic Four Agents | [agents.ts](src/agents.ts) (distinct data slices per agent, strict Zod JSON validation, fail-closed `REFUSE` on invalid output) |
| Web UI | [landing.html](public/landing.html), [index.html](public/index.html), [server.ts](src/server.ts) |

## Demo Script (5-Minute Walkthrough)
1. Open `http://127.0.0.1:3001/app` — all 4 agents start at weight `1.00` (`ACTIVE`).
2. Click **1. Bull Trap** — Johnny chases the thin-liquidity pump alone (`SIGN`), while Reed, Sue, and Ben `REFUSE`. Only `1/2` signatures → Scheduled Transaction is **blocked**. Outcome dumps → Johnny slashed `1.00 → 0.70`.
3. Click **1. Bull Trap** a second time — Johnny gets baited again (`0.70 → 0.40 < 0.50`) → **Johnny is EVICTED** via `AccountUpdateTransaction`.
4. Click **2. Clean Trade** — Reed, Sue, and Ben co-sign the Scheduled AMM swap (`$25k USDC → mHBARX`); evicted Johnny cannot sign.
5. Click **3. Pool Attack Rescue** — Oracle inflates `$10 → $40`, attacker drains `$60k`, remaining active agents co-sign the Scheduled `LendingPool.withdraw($40,000)` rescue.

## Honest Limits
- `SimpleAMM`, `LendingPool`, and `MockOracle` are testnet mocks for deterministic, reproducible demos.
- When `HEDERA_OPERATOR_ID` is unset locally, HCS falls back to `deployments/hcs-treasury.jsonl` and Scheduled Transactions run on the local Hardhat EVM while enforcing the exact same 2-of-4 signature & eviction rules.
- Outcome scoring uses scenario-defined post-round market/pool outcomes; production deployment would score against time-delayed oracle/TWAP feeds.
