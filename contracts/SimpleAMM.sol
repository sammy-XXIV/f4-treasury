// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

/// @title SimpleAMM
/// @notice Constant-product mUSDC / mHBARX DEX pool for real on-chain treasury trades.
contract SimpleAMM is ReentrancyGuard {
    using SafeERC20 for IERC20;

    IERC20 public immutable usdc;
    IERC20 public immutable asset;

    uint256 public reserveUsdc;
    uint256 public reserveAsset;
    uint256 public constant FEE_BPS = 30; // 0.30%

    event LiquidityAdded(address indexed provider, uint256 usdcAmount, uint256 assetAmount);
    event Swapped(
        address indexed trader,
        bool usdcToAsset,
        uint256 amountIn,
        uint256 amountOut,
        uint256 newSpotPrice8Dec
    );

    constructor(address usdc_, address asset_) {
        require(usdc_ != address(0) && asset_ != address(0), "SimpleAMM: zero address");
        usdc = IERC20(usdc_);
        asset = IERC20(asset_);
    }

    function addLiquidity(uint256 usdcAmount, uint256 assetAmount) external nonReentrant {
        require(usdcAmount > 0 && assetAmount > 0, "SimpleAMM: zero liquidity");
        usdc.safeTransferFrom(msg.sender, address(this), usdcAmount);
        asset.safeTransferFrom(msg.sender, address(this), assetAmount);
        reserveUsdc += usdcAmount;
        reserveAsset += assetAmount;
        emit LiquidityAdded(msg.sender, usdcAmount, assetAmount);
    }

    /// @notice Returns spot price of 1 mHBARX in 8-decimal USD (1e8 = $1.00).
    function spotPrice8Dec() public view returns (uint256) {
        if (reserveAsset == 0) return 0;
        // reserveUsdc (6 dec) * 1e20 / reserveAsset (18 dec) = 8-dec price
        return (reserveUsdc * 1e20) / reserveAsset;
    }

    function quoteUsdcToAsset(uint256 usdcIn) public view returns (uint256) {
        require(reserveUsdc > 0 && reserveAsset > 0, "SimpleAMM: empty pool");
        uint256 amountInWithFee = (usdcIn * (10_000 - FEE_BPS)) / 10_000;
        return (amountInWithFee * reserveAsset) / (reserveUsdc + amountInWithFee);
    }

    function quoteAssetToUsdc(uint256 assetIn) public view returns (uint256) {
        require(reserveUsdc > 0 && reserveAsset > 0, "SimpleAMM: empty pool");
        uint256 amountInWithFee = (assetIn * (10_000 - FEE_BPS)) / 10_000;
        return (amountInWithFee * reserveUsdc) / (reserveAsset + amountInWithFee);
    }

    function swapUsdcForAsset(uint256 usdcIn, uint256 minAssetOut) external nonReentrant returns (uint256 assetOut) {
        require(usdcIn > 0, "SimpleAMM: zero input");
        assetOut = quoteUsdcToAsset(usdcIn);
        require(assetOut >= minAssetOut, "SimpleAMM: slippage exceeded");
        usdc.safeTransferFrom(msg.sender, address(this), usdcIn);
        reserveUsdc += usdcIn;
        reserveAsset -= assetOut;
        asset.safeTransfer(msg.sender, assetOut);
        emit Swapped(msg.sender, true, usdcIn, assetOut, spotPrice8Dec());
    }

    function swapAssetForUsdc(uint256 assetIn, uint256 minUsdcOut) external nonReentrant returns (uint256 usdcOut) {
        require(assetIn > 0, "SimpleAMM: zero input");
        usdcOut = quoteAssetToUsdc(assetIn);
        require(usdcOut >= minUsdcOut, "SimpleAMM: slippage exceeded");
        asset.safeTransferFrom(msg.sender, address(this), assetIn);
        reserveAsset += assetIn;
        reserveUsdc -= usdcOut;
        usdc.safeTransfer(msg.sender, usdcOut);
        emit Swapped(msg.sender, false, assetIn, usdcOut, spotPrice8Dec());
    }
}
