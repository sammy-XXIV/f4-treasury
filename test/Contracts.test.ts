import { expect } from "chai";
import { ethers } from "hardhat";

const USDC = (n: number) => ethers.parseUnits(n.toString(), 6);
const ASSET = (n: number) => ethers.parseUnits(n.toString(), 18);
const PRICE = (n: number) => ethers.parseUnits(n.toString(), 8);

describe("F4 Treasury DeFi Contracts (AMM + LendingPool)", function () {
  it("executes real AMM swaps with spot price updates and slippage checks", async function () {
    const [owner, treasury] = await ethers.getSigners();
    const usdc = await (await ethers.getContractFactory("MockUSDC")).deploy();
    const asset = await (await ethers.getContractFactory("MockAsset")).deploy();
    const amm = await (await ethers.getContractFactory("SimpleAMM")).deploy(
      await usdc.getAddress(),
      await asset.getAddress()
    );

    // Seed AMM: $200,000 USDC + 20,000 mHBARX -> $10.00 spot
    await usdc.mint(owner.address, USDC(200_000));
    await asset.mint(owner.address, ASSET(20_000));
    await usdc.approve(await amm.getAddress(), USDC(200_000));
    await asset.approve(await amm.getAddress(), ASSET(20_000));
    await amm.addLiquidity(USDC(200_000), ASSET(20_000));

    expect(await amm.spotPrice8Dec()).to.equal(PRICE(10));

    // Treasury buys mHBARX with $20,000 USDC
    await usdc.mint(treasury.address, USDC(20_000));
    await usdc.connect(treasury).approve(await amm.getAddress(), USDC(20_000));
    const quoted = await amm.quoteUsdcToAsset(USDC(20_000));
    await amm.connect(treasury).swapUsdcForAsset(USDC(20_000), quoted);

    expect(await asset.balanceOf(treasury.address)).to.equal(quoted);
    expect(await amm.spotPrice8Dec()).to.be.greaterThan(PRICE(10));
  });

  it("supports LendingPool deposits, oracle-driven borrows, and treasury rescue withdrawals", async function () {
    const [owner, treasury, borrower] = await ethers.getSigners();
    const usdc = await (await ethers.getContractFactory("MockUSDC")).deploy();
    const asset = await (await ethers.getContractFactory("MockAsset")).deploy();
    const oracle = await (await ethers.getContractFactory("MockOracle")).deploy(PRICE(10));
    const pool = await (await ethers.getContractFactory("LendingPool")).deploy(
      await usdc.getAddress(),
      await asset.getAddress(),
      await oracle.getAddress(),
      8000
    );

    await usdc.mint(treasury.address, USDC(100_000));
    await usdc.connect(treasury).approve(await pool.getAddress(), USDC(100_000));
    await pool.connect(treasury).deposit(USDC(100_000));

    // Oracle inflates 4x ($10 -> $40), borrower drains $60,000
    await oracle.setPrice(PRICE(40));
    await asset.mint(borrower.address, ASSET(2_000));
    await asset.connect(borrower).approve(await pool.getAddress(), ASSET(2_000));
    await pool.connect(borrower).depositCollateral(ASSET(2_000));
    await pool.connect(borrower).borrow(USDC(60_000));

    expect(await pool.availableCash()).to.equal(USDC(40_000));

    // Treasury rescues remaining $40,000
    await pool.connect(treasury).withdraw(USDC(40_000));
    expect(await usdc.balanceOf(treasury.address)).to.equal(USDC(40_000));
    expect(await pool.availableCash()).to.equal(0);
  });
});
