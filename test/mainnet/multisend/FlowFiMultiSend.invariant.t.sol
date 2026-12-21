// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {FlowFiMultiSend} from "../../../contracts/mainnet/FlowFiMultiSend.sol";
import {MockToken} from "../mocks/MainnetMocks.sol";

/// Drives FlowFiMultiSend with random batches (repeated recipients, the sender among the
/// recipients, valid and invalid inputs) and direct transfers to the contract.
contract MultiSendHandler is Test {
    FlowFiMultiSend public immutable ms;
    MockToken public immutable token;

    address[3] internal senders;
    address[6] internal pool;

    /// Tokens sent straight to the contract; it must hold exactly these.
    uint256 public donated;
    /// Sum of all amounts in successful batches, and what really moved out of senders' balances.
    uint256 public totalBatched;
    uint256 public totalDebited;

    uint256 public batchesTried;
    uint256 public batchesSucceeded;
    /// A successful batch whose balances don't match its amounts exactly, or that took from
    /// someone other than the caller, or an invalid batch that went through.
    uint256 public violations;

    uint256 internal constant MAX_AMOUNT = 1e15;

    constructor(FlowFiMultiSend ms_, MockToken token_) {
        ms = ms_;
        token = token_;
        senders = [makeAddr("sender0"), makeAddr("sender1"), makeAddr("sender2")];
        for (uint256 i; i < senders.length; ++i) {
            vm.prank(senders[i]);
            token.approve(address(ms), type(uint256).max);
        }
        pool = [senders[0], senders[1], makeAddr("r0"), makeAddr("r1"), makeAddr("r2"), makeAddr("r3")];
    }

    function multiSend(uint256 senderSeed, uint256 nSeed, uint256 seed, bool fundFully, bool corrupt) external {
        address sender = senders[senderSeed % senders.length];
        uint256 n = bound(nSeed, 1, 12);
        address[] memory to = new address[](n);
        uint256[] memory amounts = new uint256[](n);
        uint256 total;
        for (uint256 i; i < n; ++i) {
            to[i] = pool[uint256(keccak256(abi.encode(seed, "to", i))) % pool.length];
            amounts[i] = bound(uint256(keccak256(abi.encode(seed, "amt", i))), 1, MAX_AMOUNT);
            total += amounts[i];
        }
        // Sometimes one entry is invalid (zero address or zero amount): the whole batch must revert.
        bool invalid;
        if (corrupt) {
            uint256 j = seed % n;
            if (seed % 2 == 0) to[j] = address(0);
            else amounts[j] = 0;
            invalid = true;
        }
        // Sometimes the sender is short of the total: the whole batch must revert.
        token.mint(sender, fundFully ? total : total / 2);
        // Transfers run in order, so a batch succeeds only if the sender can cover each one when it
        // comes up (an entry paying the sender back to itself needs the funds but doesn't spend them).
        bool expectSuccess = !invalid;
        uint256 bal = token.balanceOf(sender);
        for (uint256 i; i < n && expectSuccess; ++i) {
            if (bal < amounts[i]) expectSuccess = false;
            else if (to[i] != sender) bal -= amounts[i];
        }

        address[9] memory watch =
            [pool[0], pool[1], pool[2], pool[3], pool[4], pool[5], senders[2], address(ms), address(this)];
        int256[9] memory expected;
        for (uint256 i; i < n; ++i) {
            for (uint256 k; k < watch.length; ++k) {
                if (watch[k] == to[i]) expected[k] += int256(amounts[i]);
                if (watch[k] == sender) expected[k] -= int256(amounts[i]);
            }
        }
        uint256[9] memory before;
        for (uint256 k; k < watch.length; ++k) {
            before[k] = token.balanceOf(watch[k]);
        }
        uint256 senderBefore = token.balanceOf(sender);

        ++batchesTried;
        vm.prank(sender);
        try ms.multiSend(IERC20(address(token)), to, amounts) {
            ++batchesSucceeded;
            if (!expectSuccess) ++violations;
            for (uint256 k; k < watch.length; ++k) {
                if (int256(token.balanceOf(watch[k])) - int256(before[k]) != expected[k]) ++violations;
            }
            uint256 debited = senderBefore - token.balanceOf(sender);
            uint256 selfPaid;
            for (uint256 i; i < n; ++i) {
                if (to[i] == sender) selfPaid += amounts[i];
            }
            if (debited + selfPaid != total) ++violations;
            totalBatched += total;
            totalDebited += debited + selfPaid;
        } catch {
            if (expectSuccess) ++violations;
        }
    }

    function donate(uint256 amount) external {
        amount = bound(amount, 1, MAX_AMOUNT);
        token.mint(address(ms), amount);
        donated += amount;
    }
}

/// Properties of FlowFiMultiSend that hold after any sequence of batches.
/// Profile "multisend" (solc 0.8.24, paris, OpenZeppelin 5.4.0), as deployed on Arc Mainnet.
contract FlowFiMultiSendInvariantTest is Test {
    FlowFiMultiSend internal ms;
    MockToken internal token;
    MultiSendHandler internal handler;

    function setUp() public {
        ms = new FlowFiMultiSend();
        token = new MockToken("USD Coin", "USDC", 6);
        handler = new MultiSendHandler(ms, token);
        targetContract(address(handler));
    }

    /// The contract never holds anything from a batch: only tokens sent to it directly.
    function invariant_HoldsNothingFromBatches() public view {
        assertEq(token.balanceOf(address(ms)), handler.donated(), "multisend kept or paid out tokens");
    }

    /// Every successful batch moved exactly its amounts, only from the caller, and every invalid
    /// or underfunded batch reverted as a whole.
    function invariant_ExactTransfers() public view {
        assertEq(handler.violations(), 0, "batch moved wrong amounts or an invalid batch went through");
        assertEq(handler.totalDebited(), handler.totalBatched(), "senders paid a different total than batched");
    }

    function afterInvariant() public view {
        assertGt(handler.batchesTried(), 0, "no batch was tried in this run");
    }
}
