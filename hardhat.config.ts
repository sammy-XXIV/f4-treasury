import { HardhatUserConfig } from "hardhat/config";
import "@nomicfoundation/hardhat-toolbox";
import * as dotenv from "dotenv";

dotenv.config();

const accounts = [
  process.env.HEDERA_OPERATOR_KEY,
  process.env.JOHNNY_PRIVATE_KEY,
  process.env.REED_PRIVATE_KEY,
  process.env.SUE_PRIVATE_KEY,
  process.env.BEN_PRIVATE_KEY,
].filter((k): k is string => Boolean(k && k.length >= 64 && !/^0x0+$/.test(k)));

const config: HardhatUserConfig = {
  solidity: {
    version: "0.8.24",
    settings: {
      optimizer: { enabled: true, runs: 200 },
    },
  },
  networks: {
    hardhat: {},
    hederaTestnet: {
      url: process.env.HEDERA_RPC_URL || "https://testnet.hashio.io/api",
      chainId: 296,
      accounts,
    },
  },
};

export default config;
