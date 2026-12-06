import * as fs from "fs";
import * as path from "path";
import * as dotenv from "dotenv";
import { ethers, network } from "hardhat";
import {
  Client,
  AccountId,
  PrivateKey,
  KeyList,
  Hbar,
  AccountCreateTransaction,
  TopicCreateTransaction,
} from "@hiero-ledger/sdk";

dotenv.config();

const USDC = (n: number) => ethers.parseUnits(n.toString(), 6);
const ASSET = (n: number) => ethers.parseUnits(n.toString(), 18);
const PRICE = (n: number) => ethers.parseUnits(n.toString(), 8);

function parseKey(raw: string): PrivateKey {
  const t = raw.trim();
  return t.startsWith("0x") || /^[0-9a-fA-F]{64}$/.test(t)
    ? PrivateKey.fromStringECDSA(t.replace(/^0x/, ""))
    : PrivateKey.fromStringDer(t);
}

async function main() {
  const operatorId = process.env.HEDERA_OPERATOR_ID?.trim();
  const operatorKey = process.env.HEDERA_OPERATOR_KEY?.trim();

  if (!operatorId || !/^0\.0\.\d+$/.test(operatorId) || !operatorKey || /^0x0+$/.test(operatorKey)) {
    throw new Error(
      "Missing real HEDERA_OPERATOR_ID / HEDERA_OPERATOR_KEY in .env. Copy .env.example to .env and add your Hedera Testnet ECDSA credentials."
    );
  }

  console.log(`\nDeploying F4 Treasury to ${network.name}...`);

  // 1. Create or reuse Hedera 2-of-4 Threshold Treasury Account + HCS Topic
  const client = Client.forTestnet();
  client.setOperator(AccountId.fromString(operatorId), parseKey(operatorKey));

  const agentKeys = [
    process.env.JOHNNY_PRIVATE_KEY,
    process.env.REED_PRIVATE_KEY,
    process.env.SUE_PRIVATE_KEY,
    process.env.BEN_PRIVATE_KEY,
  ].map((k) => (k && !/^0x0+$/.test(k) ? parseKey(k) : PrivateKey.generateECDSA()));

  let treasuryAccountId = process.env.TREASURY_ACCOUNT_ID?.trim();
  if (!treasuryAccountId) {
    const keyList = new KeyList(
      agentKeys.map((k) => k.publicKey),
      2
    );
    const createAcc = await new AccountCreateTransaction()
      .setKey(keyList)
      .setInitialBalance(new Hbar(2))
      .setAccountMemo("F4 Treasury 2-of-4 AI Multisig")
      .execute(client);
    const accRec = await createAcc.getReceipt(client);
    treasuryAccountId = accRec.accountId!.toString();
    console.log(`Created 2-of-4 Treasury Account : ${treasuryAccountId}`);
  }

  let hcsTopicId = process.env.HCS_TOPIC_ID?.trim();
  if (!hcsTopicId) {
    const createTopic = await new TopicCreateTransaction()
      .setTopicMemo("F4 Treasury Pre-Outcome Reasoning & Weights")
      .execute(client);
    const topicRec = await createTopic.getReceipt(client);
    hcsTopicId = topicRec.topicId!.toString();
    console.log(`Created HCS Topic               : ${hcsTopicId}`);
  }
  client.close();

  // 2. Deploy Solidity DeFi Contracts via Hardhat JSON-RPC (Chain ID 296)
  const [deployer] = await ethers.getSigners();
  const usdc = await (await ethers.getContractFactory("MockUSDC", deployer)).deploy();
  await usdc.waitForDeployment();
  const asset = await (await ethers.getContractFactory("MockAsset", deployer)).deploy();
  await asset.waitForDeployment();
  const oracle = await (await ethers.getContractFactory("MockOracle", deployer)).deploy(PRICE(10));
  await oracle.waitForDeployment();
  const amm = await (await ethers.getContractFactory("SimpleAMM", deployer)).deploy(
    await usdc.getAddress(),
    await asset.getAddress()
  );
  await amm.waitForDeployment();
  const pool = await (await ethers.getContractFactory("LendingPool", deployer)).deploy(
    await usdc.getAddress(),
    await asset.getAddress(),
    await oracle.getAddress(),
    8000
  );
  await pool.waitForDeployment();

  // Seed AMM liquidity
  await (await usdc.mint(deployer.address, USDC(200_000))).wait();
  await (await asset.mint(deployer.address, ASSET(20_000))).wait();
  await (await usdc.approve(await amm.getAddress(), USDC(200_000))).wait();
  await (await asset.approve(await amm.getAddress(), ASSET(20_000))).wait();
  await (await amm.addLiquidity(USDC(200_000), ASSET(20_000))).wait();

  const out = {
    network: network.name,
    chainId: Number((await ethers.provider.getNetwork()).chainId),
    deployedAt: new Date().toISOString(),
    treasuryAccountId,
    hcsTopicId,
    addresses: {
      usdc: await usdc.getAddress(),
      asset: await asset.getAddress(),
      oracle: await oracle.getAddress(),
      amm: await amm.getAddress(),
      pool: await pool.getAddress(),
    },
    links: {
      treasury: `https://hashscan.io/testnet/account/${treasuryAccountId}`,
      hcsTopic: `https://hashscan.io/testnet/topic/${hcsTopicId}`,
      amm: `https://hashscan.io/testnet/contract/${await amm.getAddress()}`,
      pool: `https://hashscan.io/testnet/contract/${await pool.getAddress()}`,
    },
  };

  const dir = path.join(__dirname, "..", "deployments");
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, `${network.name}.json`), JSON.stringify(out, null, 2));

  console.log("\n=== Hedera Testnet Deployment Complete ===");
  console.table(out.links);
  console.log(
    `\nAdd these to .env:\nTREASURY_ACCOUNT_ID=${treasuryAccountId}\nHCS_TOPIC_ID=${hcsTopicId}`
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
