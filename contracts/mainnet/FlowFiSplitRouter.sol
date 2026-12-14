// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {Ownable2Step} from "@openzeppelin/contracts/access/Ownable2Step.sol";
import {Pausable} from "@openzeppelin/contracts/utils/Pausable.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";

/**
 * @title FlowFiSplitRouter
 * @notice Stateless, non-custodial split-swap execution across up to four allowlisted
 * target/spender pairs or transfer-allowlisted targets. Leg calldata MUST set this
 * contract as the output recipient in both modes.
 * @dev Stateless refers to user funds: no user balances or positions are recorded.
 * Ownership, the independent allowlists, pausing and the reentrancy guard use storage.
 * Approve mode grants only the leg budget and clears and verifies the allowance
 * before proceeding; no approval remains beyond a successful swap. Transfer mode
 * never grants approvals. Transfer-mode calldata MUST return any unused input to
 * this router (e.g. a Universal Router SWEEP command targeting this router).
 * Otherwise unused input remains with the target and is NOT recoverable by this
 * contract. Transferred input is protected only by the target being owner-allowlisted
 * for transfers and the minimum-output check.
 * Each successful swap sends its output to recipient and refunds unspent input
 * held here, including input returned by Transfer-mode targets, to the caller.
 * Pre-existing token balances are excluded from output and refunds.
 * Do not send tokens directly: there is intentionally no rescue or sweep function.
 *
 * Only ERC-20 flows are supported, including Arc USDC in its 6-decimal ERC-20
 * representation. All amounts are raw token units; native gas USDC is never used
 * as swap value. There are no payable entry points, receive or fallback functions.
 *
 * Fee-on-transfer tokenIn is unsupported: the received balance delta must exactly
 * equal amountIn or UnexpectedTokenInReceived is raised. Rebasing and otherwise
 * nonstandard balance/allowance semantics are unsupported. Output minimums refer
 * to the router's received output, not a recipient's net receipt for taxed tokens.
 * Allowlisted routers and spenders must be trusted for arbitrary caller-supplied
 * calldata. The router does not decode or rewrite DEX-specific calldata.
 *
 * Declared custom errors: DeadlineExpired, InvalidLegCount, InvalidRecipient,
 * InvalidToken, IdenticalTokens, InvalidAmountIn, InvalidLegAmount,
 * InputAmountMismatch, UnexpectedTokenInReceived, PairNotAllowed, TransferTargetNotAllowed,
 * InvalidLegAddress, TargetHasNoCode, LegCallFailed, AllowanceNotCleared,
 * InsufficientOutput, ZeroOutput, InvalidAllowlistAddress,
 * OwnershipRenunciationDisabled. OpenZeppelin and downstream errors can bubble.
 */
contract FlowFiSplitRouter is ReentrancyGuard, Pausable, Ownable2Step {
    using SafeERC20 for IERC20;

    /// @notice Maximum number of independently authorized DEX calls per swap.
    uint256 public constant MAX_LEGS = 4;

    /// @notice Approve grants a temporary allowance; Transfer sends input without approvals.
    /// @dev Both modes require calldata to send output to this router. Transfer calldata
    /// MUST also return unused input here (e.g. Universal Router SWEEP targeting this
    /// router), or it remains with the target and is NOT recoverable by this contract.
    /// Transferred input is protected only by owner transfer-allowlisting and min-output.
    enum LegMode {
        Approve,
        Transfer
    }

    /// @notice DEX execution instructions; data must route output back here.
    /// @dev Backend ABI tuple field order is (target, spender, amountIn, data, mode).
    /// Transfer calldata MUST return unused input to this router (e.g. a Universal
    /// Router SWEEP command targeting this router); otherwise it remains with the
    /// target and is NOT recoverable by this contract. Transfer grants no approvals;
    /// input is protected only by owner transfer-allowlisting and the min-output check.
    /// @param target Contract receiving the zero-value low-level call.
    /// @param spender Temporary approval recipient in Approve mode; target in Transfer mode.
    /// @param amountIn Positive input budget, strictly below uint256 maximum.
    /// @param data Complete ABI-encoded DEX call, including its selector.
    /// @param mode Input delivery mode: Approve (0) or Transfer (1), encoded last.
    struct Leg {
        address target;
        address spender;
        uint256 amountIn;
        bytes data;
        LegMode mode;
    }

    /// @dev Pre-swap balances isolate this transaction from unsolicited deposits.
    struct BalanceSnapshot {
        uint256 input;
        uint256 output;
    }

    /// @notice Whether an exact target/spender pair may execute an Approve-mode leg.
    mapping(address target => mapping(address spender => bool)) public allowed;

    /// @notice Whether a target may receive input for a Transfer-mode leg, independently of allowed.
    mapping(address target => bool) public transferAllowed;

    /// @notice The supplied deadline has passed.
    error DeadlineExpired(uint256 deadline);
    /// @notice The leg count is outside [1, MAX_LEGS].
    error InvalidLegCount(uint256 count);
    /// @notice The recipient is zero or this router (which would retain output).
    error InvalidRecipient(address recipient);
    /// @notice An input or output token is the zero address.
    error InvalidToken(address token);
    /// @notice Input and output token addresses are identical.
    error IdenticalTokens();
    /// @notice The total input amount is zero.
    error InvalidAmountIn();
    /// @notice A leg budget is zero or would constitute an unlimited approval.
    error InvalidLegAmount(uint256 index);
    /// @notice Leg budgets do not sum to the requested total input.
    error InputAmountMismatch();
    /// @notice The pull did not increase the input balance by exactly expected.
    /// @dev A balance decrease during the pull is reported as zero received.
    error UnexpectedTokenInReceived(uint256 expected, uint256 received);
    /// @notice The exact target/spender pair is not allowlisted.
    error PairNotAllowed(address target, address spender);
    /// @notice The target is not independently allowlisted to receive transferred input.
    error TransferTargetNotAllowed(address target);
    /// @notice A target/spender is a token or this router, or a Transfer spender differs from target.
    error InvalidLegAddress(uint256 index, address account);
    /// @notice A leg target has no runtime bytecode.
    error TargetHasNoCode(uint256 index, address target);
    /// @notice A leg call reverted without revert data.
    error LegCallFailed(uint256 index);
    /// @notice A spender retained an allowance despite the explicit zero reset.
    error AllowanceNotCleared(uint256 index, address spender);
    /// @notice Aggregate received output is below the user's minimum.
    error InsufficientOutput(uint256 amountOut, uint256 minAmountOut);
    /// @notice No output was received, even if the minimum was zero.
    error ZeroOutput();
    /// @notice A proposed allowlist address is zero or this router.
    error InvalidAllowlistAddress(address account);
    /// @notice Ownership cannot be renounced; two-step transfers remain enabled.
    error OwnershipRenunciationDisabled();

    /// @notice Emitted after output delivery and input refund complete.
    event SplitSwap(
        address indexed user,
        address indexed tokenIn,
        address indexed tokenOut,
        uint256 amountIn,
        uint256 amountOut,
        uint256 legCount,
        address recipient
    );

    /// @notice Emitted whenever the owner sets a target/spender authorization.
    event AllowlistUpdated(address indexed target, address indexed spender, bool allowed);

    /// @notice Emitted whenever the owner sets an independent transfer authorization.
    event TransferAllowlistUpdated(address indexed target, bool allowed);

    /// @param initialOwner Nonzero administrator with pause and allowlist authority.
    constructor(address initialOwner) Ownable(initialOwner) {}

    /**
     * @notice Execute a split swap atomically without retaining this swap's funds.
     * @dev Caller must first approve this router for amountIn. Each Approve-mode leg
     * receives only its budget as allowance, reset and verified zero before the next
     * leg. Transfer-mode legs receive their budget directly and never grant approvals;
     * their calldata must return unused input here for refund to the caller.
     * Nonempty downstream revert data is bubbled unchanged. No native value is
     * sent. All legs, output delivery and refunds revert together on any failure.
     * @param tokenIn ERC-20 input token; fee-on-transfer input is unsupported.
     * @param tokenOut Different ERC-20 output token.
     * @param amountIn Exact total input, equal to the sum of all leg budgets.
     * @param minAmountOut Minimum aggregate output received by this router.
     * @param legs One to four allowlisted DEX calls, with this router as output recipient.
     * @param recipient Output recipient, neither zero nor this router.
     * @param deadline Last permitted block timestamp, inclusive.
     * @return amountOut Aggregate output transferred to recipient in raw units.
     */
    function swap(
        address tokenIn,
        address tokenOut,
        uint256 amountIn,
        uint256 minAmountOut,
        Leg[] calldata legs,
        address recipient,
        uint256 deadline
    ) external nonReentrant whenNotPaused returns (uint256 amountOut) {
        if (block.timestamp > deadline) revert DeadlineExpired(deadline);
        if (legs.length == 0 || legs.length > MAX_LEGS) revert InvalidLegCount(legs.length);
        if (recipient == address(0) || recipient == address(this)) revert InvalidRecipient(recipient);
        if (tokenIn == address(0)) revert InvalidToken(tokenIn);
        if (tokenOut == address(0)) revert InvalidToken(tokenOut);
        if (tokenIn == tokenOut) revert IdenticalTokens();
        if (amountIn == 0) revert InvalidAmountIn();
        _validateAmounts(legs, amountIn);

        IERC20 input = IERC20(tokenIn);
        IERC20 output = IERC20(tokenOut);
        BalanceSnapshot memory beforeBalances;
        beforeBalances.output = output.balanceOf(address(this));
        beforeBalances.input = input.balanceOf(address(this));
        _pullInput(input, amountIn, beforeBalances.input);

        for (uint256 i; i < legs.length; ++i) {
            _executeLeg(input, tokenOut, legs[i], i);
        }

        amountOut = output.balanceOf(address(this)) - beforeBalances.output;
        if (amountOut < minAmountOut) revert InsufficientOutput(amountOut, minAmountOut);
        if (amountOut == 0) revert ZeroOutput();
        output.safeTransfer(recipient, amountOut);

        // Includes unused input returned by Transfer-mode targets, excluding pre-existing balances.
        uint256 leftover = input.balanceOf(address(this)) - beforeBalances.input;
        if (leftover > 0) input.safeTransfer(msg.sender, leftover);

        emit SplitSwap(msg.sender, tokenIn, tokenOut, amountIn, amountOut, legs.length, recipient);
    }

    /// @notice Set authorization for an exact target/spender pair.
    /// @dev Token-specific exclusions are enforced at swap time, not here.
    /// @param target DEX call target; cannot be zero or this router.
    /// @param spender Token spender; cannot be zero or this router.
    /// @param allowed_ Whether to authorize the pair.
    function setAllowed(address target, address spender, bool allowed_) external onlyOwner {
        if (target == address(0) || target == address(this)) revert InvalidAllowlistAddress(target);
        if (spender == address(0) || spender == address(this)) revert InvalidAllowlistAddress(spender);
        allowed[target][spender] = allowed_;
        emit AllowlistUpdated(target, spender, allowed_);
    }

    /// @notice Set transfer authorization for a target independently of target/spender pairs.
    /// @dev Token-specific exclusions are enforced at swap time, not here.
    /// @param target DEX call and input transfer target; cannot be zero or this router.
    /// @param allowed_ Whether to authorize transfers to the target.
    function setTransferAllowed(address target, bool allowed_) external onlyOwner {
        if (target == address(0) || target == address(this)) revert InvalidAllowlistAddress(target);
        transferAllowed[target] = allowed_;
        emit TransferAllowlistUpdated(target, allowed_);
    }

    /// @notice Stop new swaps; only the owner may call.
    function pause() external onlyOwner {
        _pause();
    }

    /// @notice Resume swaps; only the owner may call.
    function unpause() external onlyOwner {
        _unpause();
    }

    /// @notice Always reverts so pause authority cannot be abandoned.
    /// @dev Use inherited transferOwnership and acceptOwnership to change owner.
    function renounceOwnership() public view override onlyOwner {
        revert OwnershipRenunciationDisabled();
    }

    /// @dev Subtract budgets from the total to avoid overflowing an adversarial sum.
    function _validateAmounts(Leg[] calldata legs, uint256 amountIn) private pure {
        uint256 remaining = amountIn;
        for (uint256 i; i < legs.length; ++i) {
            uint256 budget = legs[i].amountIn;
            if (budget == 0 || budget == type(uint256).max) revert InvalidLegAmount(i);
            if (budget > remaining) revert InputAmountMismatch();
            remaining -= budget;
        }
        if (remaining != 0) revert InputAmountMismatch();
    }

    /// @dev Rejects fee-on-transfer input before granting any DEX approval.
    function _pullInput(IERC20 input, uint256 amountIn, uint256 inBefore) private {
        input.safeTransferFrom(msg.sender, address(this), amountIn);
        uint256 afterPull = input.balanceOf(address(this));
        uint256 received = afterPull >= inBefore ? afterPull - inBefore : 0;
        if (received != amountIn) revert UnexpectedTokenInReceived(amountIn, received);
    }

    /// @dev Approve legs clear and verify allowances; Transfer legs never grant approvals.
    function _executeLeg(IERC20 input, address tokenOut, Leg calldata leg, uint256 index) private {
        if (leg.mode == LegMode.Approve) {
            if (!allowed[leg.target][leg.spender]) revert PairNotAllowed(leg.target, leg.spender);
        } else {
            if (leg.spender != leg.target) revert InvalidLegAddress(index, leg.spender);
            if (!transferAllowed[leg.target]) revert TransferTargetNotAllowed(leg.target);
        }
        if (leg.target == address(input) || leg.target == tokenOut || leg.target == address(this)) {
            revert InvalidLegAddress(index, leg.target);
        }
        if (leg.spender == address(input) || leg.spender == tokenOut || leg.spender == address(this)) {
            revert InvalidLegAddress(index, leg.spender);
        }
        if (leg.target.code.length == 0) revert TargetHasNoCode(index, leg.target);

        if (leg.mode == LegMode.Approve) {
            input.forceApprove(leg.spender, leg.amountIn);
        } else {
            input.safeTransfer(leg.target, leg.amountIn);
        }
        (bool success, bytes memory returndata) = leg.target.call(leg.data);
        if (!success) {
            if (returndata.length == 0) revert LegCallFailed(index);
            assembly ("memory-safe") {
                revert(add(returndata, 0x20), mload(returndata))
            }
        }
        if (leg.mode == LegMode.Approve) {
            input.forceApprove(leg.spender, 0);
            if (input.allowance(address(this), leg.spender) != 0) {
                revert AllowanceNotCleared(index, leg.spender);
            }
        }
    }
}
