# F4 Treasury — 2-of-4 AI Multisig DeFi Treasury on Hedera

> **A treasury run by four independent AI agents where no single agent can move money alone.**  
> Every trade or lending-pool rescue is a **Hedera Scheduled Transaction** that executes only when at least **two active agents** independently co-sign it. All four commit their reasoning to **Hedera Consensus Service (HCS)** *before* the outcome is known — and agents that are repeatedly wrong lose voting weight until their key is evicted from the treasury `KeyList` on-chain.

Built for **ETHGlobal Agentic Markets — Hedera: Smartest DeFi Agent**.

---

## Live App & Verified On-Chain Proofs (Hedera Testnet · Chain ID 296)

| Component | Live Link / Proof |
| --- | --- |
| **Live Landing Page** | https://fantastic-four-production.up.railway.app |
| **Live Treasury Console** | https://fantastic-four-production.up.railway.app/app |
| **2-of-4 Treasury Account (`KeyList`)** | [`0.0.11763366`](https://hashscan.io/testnet/account/0.0.11763366) |
| **HCS Pre-Outcome & Settlement Topic** | [`0.0.11763367`](https://hashscan.io/testnet/topic/0.0.11763367) |
| **Executed 2-of-4 Scheduled Rescue** | [`0.0.11763728`](https://hashscan.io/testnet/schedule/0.0.11763728) |
| **Executed Schedule Transaction** | [`0.0.11763664@1796567193.503201791`](https://hashscan.io/testnet/transaction/0.0.11763664@1796567193.503201791) |
| **Live `AccountUpdateTransaction` KeyList Rotation** | [`0.0.11763664@1796567151.844434900`](https://hashscan.io/testnet/transaction/0.0.11763664@1796567151.844434900) |
| **SimpleAMM Contract (`mUSDC / mHBARX`)** | [`0x539972A4f2087D46baBbc322F73c9eF1E07F7c4f`](https://hashscan.io/testnet/contract/0x539972A4f2087D46baBbc322F73c9eF1E07F7c4f) |
| **LendingPool Contract** | [`0xC33aC45B6dF80BE339C0837E217Df5ac885F50aA`](https://hashscan.io/testnet/contract/0xC33aC45B6dF80BE339C0837E217Df5ac885F50aA) |
| **MockOracle Contract** | [`0xA53a15E88E96F81bAe153A3c6DFa5B5Efa23f99e`](https://hashscan.io/testnet/contract/0xA53a15E88E96F81bAe153A3c6DFa5B5Efa23f99e) |
| **MockUSDC (`6` dec)** | [`0x42b0F50AD99394845BD45e4D1ADEbDA467b32294`](https://hashscan.io/testnet/contract/0x42b0F50AD99394845BD45e4D1ADEbDA467b32294) |
| **MockAsset (`mHBARX`, `18` dec)** | [`0xf7F84B1f779E27C8ddB9a02E0F135341C3d22aBC`](https://hashscan.io/testnet/contract/0xf7F84B1f779E27C8ddB9a02E0F135341C3d22aBC) |

---

## Architecture

```mermaid
flowchart LR
  M[On-Chain Telemetry<br/>SimpleAMM · LendingPool · Oracle] --> A1[01 Johnny Storm<br/>Momentum Scout]
  M --> A2[02 Reed Richards<br/>Oracle & Liquidity]
  M --> A3[03 Sue Storm<br/>Treasury Risk]
  M --> A4[04 Ben Grimm<br/>Contrarian Skeptic]

  A1 & A2 & A3 & A4 -->|Strict Zod JSON| HCS1[HCS Pre-Outcome Commit<br/>Topic 0.0.11763367]
  HCS1 -->|keccak256 memoHash| SCH[Hedera Scheduled Transaction<br/>2-of-4 KeyList 0.0.11763366]
  SCH -->|>= 2 Active Signatures| EXEC[On-Chain Execution<br/>Trade or Pool Rescue]
  EXEC --> OUT[Objective Outcome Scoring<br/>+0.10 Right / -0.30 Wrong]
  OUT -->|Weight < 0.50| EVICT[AccountUpdateTransaction<br/>Evict Agent Key from KeyList]
  OUT --> HCS2[HCS Post-Outcome Settlement<br/>Topic 0.0.11763367]
```

---

## How the Agents Make Decisions

All numerical calculations (spreads, cash drops, LTVs, position ratios) are computed deterministically in TypeScript before the LLM is called. Each of the **Fantastic Four** receives **only its own telemetry slice** so they naturally disagree rather than echoing a single prompt, and every response is validated against a strict **Zod** schema (invalid or missing output fails closed to `REFUSE`):

| Agent | Role | Exclusive Telemetry Slice | Behavior |
| --- | --- | --- | --- |
| **Johnny Storm** | Momentum Scout | AMM spot velocity, volume spike multiplier, pool cash drop % | Fast to call breakouts and rapid outflows; vulnerable to thin-liquidity bull traps |
| **Reed Richards** | Oracle & Liquidity Analyst | Oracle vs. AMM spread %, borrower solvency at market price, pool cash | Separates genuine oracle manipulation exploits from normal solvent borrows |
| **Sue Storm** | Treasury Risk Allocator | Liquid USDC, mHBARX balance, pool deposit, position size vs. reserve cap | Enforces capital preservation and sizing discipline |
| **Ben Grimm** | Contrarian Skeptic | AMM sellable depth, data age/staleness, trap exhaustion flags | Refuses thin depth, stale data, and overcrowded momentum traps |

### Native Hedera Guardrails & Meritocratic Weight Slashing
1. **Commit-Before-Outcome (HCS):** Before any funds move or market outcomes settle, all four agents' votes, predictions, and reasoning are published to HCS topic [`0.0.11763367`](https://hashscan.io/testnet/topic/0.0.11763367). The `keccak256` hash of the record is attached as the `ScheduleMemo`.
2. **2-of-4 Scheduled Execution:** Agent 1 submits `ScheduleCreateTransaction`; funds remain untouched until a second active agent independently submits `ScheduleSignTransaction`. A lone agent (`1/2`) can never move money.
3. **Objective Scoring & Key Eviction:** Once the round's outcome settles, pre-committed votes are scored (`+0.10` weight for right calls, `−0.30` for wrong calls) and logged to HCS. Any agent whose weight drops below **`0.50`** is evicted from the live Hedera Treasury `KeyList` via `AccountUpdateTransaction` and locked out of signing future rounds.

---

## Interactive Scenarios

Each scenario runs live from the dashboard at [`/app`](https://fantastic-four-production.up.railway.app/app) with weights persisting across rounds:

1. **Bull Trap** — Spot pumps `+18%` on thin `$45k` depth above the `$10` oracle. Johnny signs alone (`1/2` blocked); Reed, Sue, and Ben refuse. Run twice to watch Johnny slash `1.00 → 0.70 → 0.40` and get **evicted** on-chain.
2. **Clean Trade** — Oracle and AMM agree at `$10` with `$200k` depth. Active agents co-sign a Scheduled AMM swap (`$25k USDC → mHBARX`).
3. **Pool Rescue** — Oracle inflates `$10 → $40` (`+300%`) and drains `$60k` from `LendingPool`. Active agents co-sign a live **2-of-4 Hedera Scheduled Transaction** to rescue treasury funds (evicted agents cannot sign).
4. **False Alarm** — Solvent `$30k` borrow with matching prices. Agents refuse panic withdrawal and preserve pool yield.

---

## Local Setup & Commands

### Prerequisites
- Node.js `>= 20`
- Hedera Testnet ECDSA operator account ([portal.hedera.com](https://portal.hedera.com))
- Any OpenAI-compatible, Anthropic, or Gemini API key (configured via `.env`)

### Install & Test
```bash
git clone https://github.com/sammy-XXIV/f4-treasury.git
cd f4-treasury
npm install
npx hardhat test
```

### Configure Environment
```bash
cp .env.example .env
```
Set `HEDERA_OPERATOR_ID`, `HEDERA_OPERATOR_KEY`, `JOHNNY/REED/SUE/BEN_PRIVATE_KEY`, `LLM_PROVIDER`, `LLM_API_KEY`, `LLM_MODEL`, and (if using Orbio or another gateway) `LLM_BASE_URL`.

### Deploy to Hedera Testnet & Run Dashboard
```bash
# Deploy all 5 contracts + create 2-of-4 Treasury Account & HCS Topic
npm run setup:testnet

# Start live dashboard (Landing at / and Console at /app)
npm run dashboard
```

---

## Project Structure

```text
contracts/
  MockUSDC.sol            # 6-decimal stablecoin
  MockAsset.sol           # 18-decimal mHBARX tradeable asset
  MockOracle.sol          # 8-decimal USD oracle with timestamp support
  SimpleAMM.sol           # Constant-product mUSDC / mHBARX DEX
  LendingPool.sol         # Lending pool for deposits & emergency rescues
src/
  hederaTreasury.ts       # @hiero-ledger/sdk KeyList, ScheduleCreate/Sign, AccountUpdate eviction
  hcsAndWeights.ts        # Pre/post-outcome HCS logger & meritocratic weight slashing
  agents.ts               # Fantastic Four distinct LLM agents + strict Zod validation
  session.ts              # Persistent multi-round treasury session runner
  server.ts               # Lightweight HTTP server (landing page, console, JSON API)
public/
  landing.html            # Scroll-reveal landing page with dedicated agent chapters
  index.html              # Single-screen live treasury console
scripts/
  setupTestnet.ts         # One-command Hedera Testnet contract + KeyList + HCS deployment
test/
  Contracts.test.ts       # AMM & LendingPool Solidity unit tests
  TreasuryFlow.test.ts    # End-to-end 2-of-4 signing, HCS commit, & eviction tests
```
