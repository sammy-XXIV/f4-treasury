// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import "./MockOracle.sol";

/// @title LendingPool
/// @notice Minimal zero-interest lending pool where the 4-agent treasury parks idle USDC and executes rescues.
contract LendingPool is ReentrancyGuard {
    using SafeERC20 for IERC20;

    IERC20 public immutable usdc;
    IERC20 public immutable collateralToken;
    MockOracle public immutable oracle;
    uint256 public immutable collateralFactorBps;

    mapping(address => uint256) public deposits;
    mapping(address => uint256) public collateral;
    mapping(address => uint256) public debt;

    uint256 public totalDeposits;
    uint256 public totalBorrows;

    event Deposited(address indexed user, uint256 amount, uint256 poolCash);
    event Withdrawn(address indexed user, uint256 amount, uint256 poolCash);
    event Borrowed(address indexed borrower, uint256 amount, uint256 poolCash);

    constructor(address usdc_, address collateralToken_, address oracle_, uint256 collateralFactorBps_) {
        require(usdc_ != address(0) && collateralToken_ != address(0) && oracle_ != address(0), "LendingPool: zero address");
        usdc = IERC20(usdc_);
        collateralToken = IERC20(collateralToken_);
        oracle = MockOracle(oracle_);
        collateralFactorBps = collateralFactorBps_;
    }

    function availableCash() public view returns (uint256) {
        return usdc.balanceOf(address(this));
    }

    function maxBorrowable(address user) public view returns (uint256) {
        uint256 valueUsdc = (collateral[user] * oracle.price()) / 1e20;
        return (valueUsdc * collateralFactorBps) / 10_000;
    }

    function deposit(uint256 amount) external nonReentrant {
        require(amount > 0, "LendingPool: zero amount");
        usdc.safeTransferFrom(msg.sender, address(this), amount);
        deposits[msg.sender] += amount;
        totalDeposits += amount;
        emit Deposited(msg.sender, amount, availableCash());
    }

    function withdraw(uint256 amount) external nonReentrant {
        require(amount > 0, "LendingPool: zero amount");
        require(deposits[msg.sender] >= amount, "LendingPool: insufficient deposit");
        require(availableCash() >= amount, "LendingPool: insufficient cash");
        deposits[msg.sender] -= amount;
        totalDeposits -= amount;
        usdc.safeTransfer(msg.sender, amount);
        emit Withdrawn(msg.sender, amount, availableCash());
    }

    function depositCollateral(uint256 amount) external nonReentrant {
        require(amount > 0, "LendingPool: zero amount");
        collateralToken.safeTransferFrom(msg.sender, address(this), amount);
        collateral[msg.sender] += amount;
    }

    function borrow(uint256 amount) external nonReentrant {
        require(amount > 0, "LendingPool: zero amount");
        require(availableCash() >= amount, "LendingPool: insufficient cash");
        uint256 newDebt = debt[msg.sender] + amount;
        require(newDebt <= maxBorrowable(msg.sender), "LendingPool: exceeds borrow limit");
        debt[msg.sender] = newDebt;
        totalBorrows += amount;
        usdc.safeTransfer(msg.sender, amount);
        emit Borrowed(msg.sender, amount, availableCash());
    }
}
