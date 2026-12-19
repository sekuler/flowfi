// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {Pausable} from "@openzeppelin/contracts/utils/Pausable.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {FlowFiSplitRouter} from "../../../contracts/mainnet/FlowFiSplitRouter.sol";
import {
    MockToken,
    FeeToken,
    StickyAllowanceToken,
    NoReturnToken,
    FalseReturnToken,
    MockApproveDex,
    MockTransferDex,
    ReentrantDex
} from "../mocks/MainnetMocks.sol";

/// FlowFiSplitRouter as deployed on Arc Mainnet (0x053bd67670f6c85facbdff65721ecfb5a3ef50a6):
/// solc 0.8.28, cancun, optimizer 200, OpenZeppelin 5.7.0 (see foundry.toml, profile "router").
contract FlowFiSplitRouterTest is Test {
    FlowFiSplitRouter internal router;
    MockToken internal usdc;
    MockToken internal eurc;
    MockApproveDex internal kyber;
    MockApproveDex internal de1;
    MockTransferDex internal uni;

    address internal owner = makeAddr("owner");
    address internal user = makeAddr("user");
    address internal friend = makeAddr("friend");
    address internal attacker = makeAddr("attacker");

    uint256 internal constant START = 1_000_000e6;

    event SplitSwap(
        address indexed user,
        address indexed tokenIn,
        address indexed tokenOut,
        uint256 amountIn,
        uint256 amountOut,
        uint256 legCount,
        address recipient
    );
    event AllowlistUpdated(address indexed target, address indexed spender, bool allowed);
    event TransferAllowlistUpdated(address indexed target, bool allowed);

    function setUp() public {
        router = new FlowFiSplitRouter(owner);
        usdc = new MockToken("USD Coin", "USDC", 6);
        eurc = new MockToken("Euro Coin", "EURC", 6);
        kyber = new MockApproveDex();
        de1 = new MockApproveDex();
        uni = new MockTransferDex();

        vm.startPrank(owner);
        router.setAllowed(address(kyber), address(kyber), true);
        router.setAllowed(address(de1), address(de1), true);
        router.setTransferAllowed(address(uni), true);
        vm.stopPrank();

        eurc.mint(address(kyber), 1e40);
        eurc.mint(address(de1), 1e40);
        eurc.mint(address(uni), 1e40);

        usdc.mint(user, START);
        vm.prank(user);
        usdc.approve(address(router), type(uint256).max);
    }

    // ---------------------------------------------------------------- helpers

    function _approveLeg(MockApproveDex dex, address tin, address tout, uint256 budget, uint256 pull, uint256 out)
        internal
        view
        returns (FlowFiSplitRouter.Leg memory)
    {
        return FlowFiSplitRouter.Leg({
            target: address(dex),
            spender: address(dex),
            amountIn: budget,
            data: abi.encodeCall(MockApproveDex.swap, (tin, tout, pull, out, address(router))),
            mode: FlowFiSplitRouter.LegMode.Approve
        });
    }

    function _approveLeg(MockApproveDex dex, uint256 budget, uint256 pull, uint256 out)
        internal
        view
        returns (FlowFiSplitRouter.Leg memory)
    {
        return _approveLeg(dex, address(usdc), address(eurc), budget, pull, out);
    }

    function _transferLeg(uint256 budget, uint256 spend, uint256 out, bool sweep)
        internal
        view
        returns (FlowFiSplitRouter.Leg memory)
    {
        return FlowFiSplitRouter.Leg({
            target: address(uni),
            spender: address(uni),
            amountIn: budget,
            data: abi.encodeCall(
                MockTransferDex.execute, (address(usdc), address(eurc), spend, out, address(router), sweep, address(router))
            ),
            mode: FlowFiSplitRouter.LegMode.Transfer
        });
    }

    function _one(FlowFiSplitRouter.Leg memory l) internal pure returns (FlowFiSplitRouter.Leg[] memory legs) {
        legs = new FlowFiSplitRouter.Leg[](1);
        legs[0] = l;
    }

    function _swap(FlowFiSplitRouter.Leg[] memory legs, uint256 amountIn, uint256 minOut) internal returns (uint256) {
        vm.prank(user);
        return router.swap(address(usdc), address(eurc), amountIn, minOut, legs, user, block.timestamp);
    }

    function _assertRouterClean() internal view {
        assertEq(usdc.balanceOf(address(router)), 0, "router kept input");
        assertEq(eurc.balanceOf(address(router)), 0, "router kept output");
        assertEq(usdc.allowance(address(router), address(kyber)), 0, "kyber allowance left");
        assertEq(usdc.allowance(address(router), address(de1)), 0, "de1 allowance left");
        assertEq(usdc.allowance(address(router), address(uni)), 0, "uni allowance left");
    }

    // ---------------------------------------------------------------- admin

    function test_Constructor_SetsOwner() public view {
        assertEq(router.owner(), owner);
        assertEq(router.MAX_LEGS(), 4);
        assertFalse(router.paused());
    }

    function test_Constructor_RejectsZeroOwner() public {
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableInvalidOwner.selector, address(0)));
        new FlowFiSplitRouter(address(0));
    }

    function test_AdminFunctions_OnlyOwner() public {
        bytes memory err = abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, attacker);
        vm.startPrank(attacker);
        vm.expectRevert(err);
        router.setAllowed(address(kyber), address(kyber), false);
        vm.expectRevert(err);
        router.setTransferAllowed(address(uni), false);
        vm.expectRevert(err);
        router.pause();
        vm.expectRevert(err);
        router.unpause();
        vm.expectRevert(err);
        router.transferOwnership(attacker);
        vm.expectRevert(err);
        router.renounceOwnership();
        vm.stopPrank();
    }

    function test_RenounceOwnership_AlwaysReverts() public {
        vm.prank(owner);
        vm.expectRevert(FlowFiSplitRouter.OwnershipRenunciationDisabled.selector);
        router.renounceOwnership();
        assertEq(router.owner(), owner);
    }

    function test_Ownership_IsTwoStep() public {
        address next = makeAddr("next");
        vm.prank(owner);
        router.transferOwnership(next);
        assertEq(router.owner(), owner, "owner changed before accept");
        assertEq(router.pendingOwner(), next);

        vm.prank(attacker);
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, attacker));
        router.acceptOwnership();

        vm.prank(next);
        router.acceptOwnership();
        assertEq(router.owner(), next);
        assertEq(router.pendingOwner(), address(0));
    }

    function test_SetAllowed_RejectsZeroAndSelf() public {
        vm.startPrank(owner);
        vm.expectRevert(abi.encodeWithSelector(FlowFiSplitRouter.InvalidAllowlistAddress.selector, address(0)));
        router.setAllowed(address(0), address(kyber), true);
        vm.expectRevert(abi.encodeWithSelector(FlowFiSplitRouter.InvalidAllowlistAddress.selector, address(router)));
        router.setAllowed(address(router), address(kyber), true);
        vm.expectRevert(abi.encodeWithSelector(FlowFiSplitRouter.InvalidAllowlistAddress.selector, address(0)));
        router.setAllowed(address(kyber), address(0), true);
        vm.expectRevert(abi.encodeWithSelector(FlowFiSplitRouter.InvalidAllowlistAddress.selector, address(router)));
        router.setAllowed(address(kyber), address(router), true);
        vm.expectRevert(abi.encodeWithSelector(FlowFiSplitRouter.InvalidAllowlistAddress.selector, address(0)));
        router.setTransferAllowed(address(0), true);
        vm.expectRevert(abi.encodeWithSelector(FlowFiSplitRouter.InvalidAllowlistAddress.selector, address(router)));
        router.setTransferAllowed(address(router), true);
        vm.stopPrank();
    }

    function test_Allowlists_ToggleAndEmit() public {
        vm.startPrank(owner);
        vm.expectEmit(true, true, false, true, address(router));
        emit AllowlistUpdated(address(kyber), address(de1), true);
        router.setAllowed(address(kyber), address(de1), true);
        assertTrue(router.allowed(address(kyber), address(de1)));
        router.setAllowed(address(kyber), address(de1), false);
        assertFalse(router.allowed(address(kyber), address(de1)));

        vm.expectEmit(true, false, false, true, address(router));
        emit TransferAllowlistUpdated(address(uni), false);
        router.setTransferAllowed(address(uni), false);
        assertFalse(router.transferAllowed(address(uni)));
        vm.stopPrank();
        // The two lists are independent.
        assertFalse(router.transferAllowed(address(kyber)));
        assertFalse(router.allowed(address(uni), address(uni)));
    }

    function test_Pause_BlocksSwapsAndUnpauseRestores() public {
        vm.prank(owner);
        router.pause();
        FlowFiSplitRouter.Leg[] memory legs = _one(_approveLeg(kyber, 100e6, 100e6, 90e6));
        vm.prank(user);
        vm.expectRevert(Pausable.EnforcedPause.selector);
        router.swap(address(usdc), address(eurc), 100e6, 1, legs, user, block.timestamp);

        vm.prank(owner);
        router.unpause();
        assertEq(_swap(legs, 100e6, 1), 90e6);
    }

    // ---------------------------------------------------------------- input validation

    function test_Revert_DeadlineExpired_AndDeadlineIsInclusive() public {
        vm.warp(1_000_000);
        FlowFiSplitRouter.Leg[] memory legs = _one(_approveLeg(kyber, 100e6, 100e6, 90e6));
        vm.prank(user);
        vm.expectRevert(abi.encodeWithSelector(FlowFiSplitRouter.DeadlineExpired.selector, block.timestamp - 1));
        router.swap(address(usdc), address(eurc), 100e6, 1, legs, user, block.timestamp - 1);

        vm.prank(user);
        router.swap(address(usdc), address(eurc), 100e6, 1, legs, user, block.timestamp);
    }

    function test_Revert_LegCount() public {
        FlowFiSplitRouter.Leg[] memory none = new FlowFiSplitRouter.Leg[](0);
        vm.prank(user);
        vm.expectRevert(abi.encodeWithSelector(FlowFiSplitRouter.InvalidLegCount.selector, 0));
        router.swap(address(usdc), address(eurc), 100e6, 1, none, user, block.timestamp);

        FlowFiSplitRouter.Leg[] memory five = new FlowFiSplitRouter.Leg[](5);
        for (uint256 i; i < 5; ++i) five[i] = _approveLeg(kyber, 20e6, 20e6, 1e6);
        vm.prank(user);
        vm.expectRevert(abi.encodeWithSelector(FlowFiSplitRouter.InvalidLegCount.selector, 5));
        router.swap(address(usdc), address(eurc), 100e6, 1, five, user, block.timestamp);
    }

    function test_Revert_BadRecipient() public {
        FlowFiSplitRouter.Leg[] memory legs = _one(_approveLeg(kyber, 100e6, 100e6, 90e6));
        vm.startPrank(user);
        vm.expectRevert(abi.encodeWithSelector(FlowFiSplitRouter.InvalidRecipient.selector, address(0)));
        router.swap(address(usdc), address(eurc), 100e6, 1, legs, address(0), block.timestamp);
        vm.expectRevert(abi.encodeWithSelector(FlowFiSplitRouter.InvalidRecipient.selector, address(router)));
        router.swap(address(usdc), address(eurc), 100e6, 1, legs, address(router), block.timestamp);
        vm.stopPrank();
    }

    function test_Revert_BadTokens() public {
        FlowFiSplitRouter.Leg[] memory legs = _one(_approveLeg(kyber, 100e6, 100e6, 90e6));
        vm.startPrank(user);
        vm.expectRevert(abi.encodeWithSelector(FlowFiSplitRouter.InvalidToken.selector, address(0)));
        router.swap(address(0), address(eurc), 100e6, 1, legs, user, block.timestamp);
        vm.expectRevert(abi.encodeWithSelector(FlowFiSplitRouter.InvalidToken.selector, address(0)));
        router.swap(address(usdc), address(0), 100e6, 1, legs, user, block.timestamp);
        vm.expectRevert(FlowFiSplitRouter.IdenticalTokens.selector);
        router.swap(address(usdc), address(usdc), 100e6, 1, legs, user, block.timestamp);
        vm.stopPrank();
    }

    function test_Revert_ZeroAmountIn() public {
        FlowFiSplitRouter.Leg[] memory legs = _one(_approveLeg(kyber, 100e6, 100e6, 90e6));
        vm.prank(user);
        vm.expectRevert(FlowFiSplitRouter.InvalidAmountIn.selector);
        router.swap(address(usdc), address(eurc), 0, 1, legs, user, block.timestamp);
    }

    function test_Revert_LegBudgets() public {
        // zero budget
        FlowFiSplitRouter.Leg[] memory legs = new FlowFiSplitRouter.Leg[](2);
        legs[0] = _approveLeg(kyber, 100e6, 100e6, 90e6);
        legs[1] = _approveLeg(de1, 0, 0, 0);
        vm.prank(user);
        vm.expectRevert(abi.encodeWithSelector(FlowFiSplitRouter.InvalidLegAmount.selector, 1));
        router.swap(address(usdc), address(eurc), 100e6, 1, legs, user, block.timestamp);

        // unlimited budget
        FlowFiSplitRouter.Leg[] memory maxLeg = _one(_approveLeg(kyber, type(uint256).max, 1, 1));
        vm.prank(user);
        vm.expectRevert(abi.encodeWithSelector(FlowFiSplitRouter.InvalidLegAmount.selector, 0));
        router.swap(address(usdc), address(eurc), type(uint256).max, 1, maxLeg, user, block.timestamp);

        // budgets above the total
        legs[1] = _approveLeg(de1, 1, 1, 1);
        vm.prank(user);
        vm.expectRevert(FlowFiSplitRouter.InputAmountMismatch.selector);
        router.swap(address(usdc), address(eurc), 100e6, 1, legs, user, block.timestamp);

        // budgets below the total
        vm.prank(user);
        vm.expectRevert(FlowFiSplitRouter.InputAmountMismatch.selector);
        router.swap(address(usdc), address(eurc), 200e6, 1, legs, user, block.timestamp);
    }

    function test_Revert_BudgetSumOverflowIsCaught() public {
        FlowFiSplitRouter.Leg[] memory legs = new FlowFiSplitRouter.Leg[](2);
        legs[0] = _approveLeg(kyber, type(uint256).max - 1, 1, 1);
        legs[1] = _approveLeg(de1, 2, 1, 1);
        vm.prank(user);
        vm.expectRevert(FlowFiSplitRouter.InputAmountMismatch.selector);
        router.swap(address(usdc), address(eurc), 5, 1, legs, user, block.timestamp);
    }

    function test_Revert_PairNotAllowed() public {
        MockApproveDex unknown = new MockApproveDex();
        FlowFiSplitRouter.Leg[] memory legs = _one(_approveLeg(unknown, 100e6, 100e6, 90e6));
        vm.prank(user);
        vm.expectRevert(abi.encodeWithSelector(FlowFiSplitRouter.PairNotAllowed.selector, address(unknown), address(unknown)));
        router.swap(address(usdc), address(eurc), 100e6, 1, legs, user, block.timestamp);

        // An allowlisted target with a different, unlisted spender is rejected too.
        legs[0].spender = address(de1);
        vm.prank(user);
        vm.expectRevert(abi.encodeWithSelector(FlowFiSplitRouter.PairNotAllowed.selector, address(unknown), address(de1)));
        router.swap(address(usdc), address(eurc), 100e6, 1, legs, user, block.timestamp);
    }

    function test_Revert_TransferModeChecks() public {
        // An Approve-only pair cannot be used in Transfer mode.
        FlowFiSplitRouter.Leg[] memory legs = _one(_approveLeg(kyber, 100e6, 0, 90e6));
        legs[0].mode = FlowFiSplitRouter.LegMode.Transfer;
        vm.prank(user);
        vm.expectRevert(abi.encodeWithSelector(FlowFiSplitRouter.TransferTargetNotAllowed.selector, address(kyber)));
        router.swap(address(usdc), address(eurc), 100e6, 1, legs, user, block.timestamp);

        // Transfer mode requires spender == target.
        legs = _one(_transferLeg(100e6, 100e6, 90e6, true));
        legs[0].spender = address(kyber);
        vm.prank(user);
        vm.expectRevert(abi.encodeWithSelector(FlowFiSplitRouter.InvalidLegAddress.selector, 0, address(kyber)));
        router.swap(address(usdc), address(eurc), 100e6, 1, legs, user, block.timestamp);

        // A Transfer-only target cannot be used in Approve mode.
        legs = _one(_transferLeg(100e6, 100e6, 90e6, true));
        legs[0].mode = FlowFiSplitRouter.LegMode.Approve;
        vm.prank(user);
        vm.expectRevert(abi.encodeWithSelector(FlowFiSplitRouter.PairNotAllowed.selector, address(uni), address(uni)));
        router.swap(address(usdc), address(eurc), 100e6, 1, legs, user, block.timestamp);
    }

    /// Even if the owner allowlists a token by mistake, a leg can never call the input or
    /// output token (which would let calldata spend other users' approvals to the router).
    function test_Revert_LegCannotTargetSwapTokens() public {
        vm.startPrank(owner);
        router.setAllowed(address(usdc), address(usdc), true);
        router.setAllowed(address(eurc), address(eurc), true);
        router.setAllowed(address(kyber), address(eurc), true);
        router.setTransferAllowed(address(usdc), true);
        vm.stopPrank();

        address victim = makeAddr("victim");
        usdc.mint(victim, 500e6);
        vm.prank(victim);
        usdc.approve(address(router), type(uint256).max);

        bytes memory steal = abi.encodeCall(MockToken.transferFrom, (victim, attacker, 500e6));
        FlowFiSplitRouter.Leg[] memory legs = _one(
            FlowFiSplitRouter.Leg(address(usdc), address(usdc), 1e6, steal, FlowFiSplitRouter.LegMode.Approve)
        );
        usdc.mint(attacker, 1e6);
        vm.startPrank(attacker);
        usdc.approve(address(router), 1e6);
        vm.expectRevert(abi.encodeWithSelector(FlowFiSplitRouter.InvalidLegAddress.selector, 0, address(usdc)));
        router.swap(address(usdc), address(eurc), 1e6, 0, legs, attacker, block.timestamp);

        legs[0].mode = FlowFiSplitRouter.LegMode.Transfer;
        vm.expectRevert(abi.encodeWithSelector(FlowFiSplitRouter.InvalidLegAddress.selector, 0, address(usdc)));
        router.swap(address(usdc), address(eurc), 1e6, 0, legs, attacker, block.timestamp);

        // output token as target
        legs[0] = FlowFiSplitRouter.Leg(address(eurc), address(eurc), 1e6, steal, FlowFiSplitRouter.LegMode.Approve);
        vm.expectRevert(abi.encodeWithSelector(FlowFiSplitRouter.InvalidLegAddress.selector, 0, address(eurc)));
        router.swap(address(usdc), address(eurc), 1e6, 0, legs, attacker, block.timestamp);

        // output token as spender
        legs[0] = _approveLeg(kyber, 1e6, 1e6, 1e6);
        legs[0].spender = address(eurc);
        vm.expectRevert(abi.encodeWithSelector(FlowFiSplitRouter.InvalidLegAddress.selector, 0, address(eurc)));
        router.swap(address(usdc), address(eurc), 1e6, 0, legs, attacker, block.timestamp);
        vm.stopPrank();

        assertEq(usdc.balanceOf(victim), 500e6, "victim funds moved");
    }

    function test_Revert_TargetWithoutCode() public {
        address eoa = makeAddr("eoa");
        vm.prank(owner);
        router.setAllowed(eoa, eoa, true);
        FlowFiSplitRouter.Leg[] memory legs = _one(
            FlowFiSplitRouter.Leg(eoa, eoa, 100e6, hex"", FlowFiSplitRouter.LegMode.Approve)
        );
        vm.prank(user);
        vm.expectRevert(abi.encodeWithSelector(FlowFiSplitRouter.TargetHasNoCode.selector, 0, eoa));
        router.swap(address(usdc), address(eurc), 100e6, 1, legs, user, block.timestamp);
    }

    function test_Revert_LegFailures() public {
        FlowFiSplitRouter.Leg[] memory legs = _one(_approveLeg(kyber, 100e6, 100e6, 90e6));
        legs[0].data = abi.encodeCall(MockApproveDex.revertWithReason, ());
        vm.prank(user);
        vm.expectRevert(bytes("dex: no route"));
        router.swap(address(usdc), address(eurc), 100e6, 1, legs, user, block.timestamp);

        legs[0].data = abi.encodeCall(MockApproveDex.revertEmpty, ());
        vm.prank(user);
        vm.expectRevert(abi.encodeWithSelector(FlowFiSplitRouter.LegCallFailed.selector, 0));
        router.swap(address(usdc), address(eurc), 100e6, 1, legs, user, block.timestamp);
    }

    function test_Revert_InsufficientAndZeroOutput() public {
        FlowFiSplitRouter.Leg[] memory legs = _one(_approveLeg(kyber, 100e6, 100e6, 90e6));
        vm.prank(user);
        vm.expectRevert(abi.encodeWithSelector(FlowFiSplitRouter.InsufficientOutput.selector, 90e6, 90e6 + 1));
        router.swap(address(usdc), address(eurc), 100e6, 90e6 + 1, legs, user, block.timestamp);

        // Zero output is refused even with a zero minimum.
        legs = _one(_approveLeg(kyber, 100e6, 100e6, 0));
        vm.prank(user);
        vm.expectRevert(FlowFiSplitRouter.ZeroOutput.selector);
        router.swap(address(usdc), address(eurc), 100e6, 0, legs, user, block.timestamp);
    }

    /// Output sent anywhere but the router does not count toward the minimum.
    function test_Revert_OutputNotPaidToRouter() public {
        FlowFiSplitRouter.Leg[] memory legs = _one(_approveLeg(kyber, 100e6, 100e6, 90e6));
        legs[0].data = abi.encodeCall(MockApproveDex.swap, (address(usdc), address(eurc), 100e6, 90e6, user));
        vm.prank(user);
        vm.expectRevert(FlowFiSplitRouter.ZeroOutput.selector);
        router.swap(address(usdc), address(eurc), 100e6, 0, legs, user, block.timestamp);
    }

    function test_Revert_FeeOnTransferInput() public {
        FeeToken fee = new FeeToken();
        fee.mint(user, 1000e18);
        vm.prank(user);
        fee.approve(address(router), type(uint256).max);
        FlowFiSplitRouter.Leg[] memory legs = _one(_approveLeg(kyber, address(fee), address(eurc), 100e18, 99e18, 1e6));
        vm.prank(user);
        vm.expectRevert(abi.encodeWithSelector(FlowFiSplitRouter.UnexpectedTokenInReceived.selector, 100e18, 99e18));
        router.swap(address(fee), address(eurc), 100e18, 1, legs, user, block.timestamp);
    }

    function test_Revert_AllowanceNotCleared() public {
        StickyAllowanceToken sticky = new StickyAllowanceToken();
        sticky.mint(user, 1000e18);
        vm.prank(user);
        sticky.approve(address(router), type(uint256).max);
        // The DEX uses only part of its allowance, and the token ignores approve(spender, 0).
        FlowFiSplitRouter.Leg[] memory legs =
            _one(_approveLeg(kyber, address(sticky), address(eurc), 100e18, 60e18, 1e6));
        vm.prank(user);
        vm.expectRevert(abi.encodeWithSelector(FlowFiSplitRouter.AllowanceNotCleared.selector, 0, address(kyber)));
        router.swap(address(sticky), address(eurc), 100e18, 1, legs, user, block.timestamp);
    }

    function test_Revert_LegCannotSpendMoreThanItsBudget() public {
        FlowFiSplitRouter.Leg[] memory legs = new FlowFiSplitRouter.Leg[](2);
        legs[0] = _approveLeg(kyber, 40e6, 100e6, 90e6); // tries to pull the whole swap
        legs[1] = _approveLeg(de1, 60e6, 60e6, 50e6);
        vm.prank(user);
        vm.expectRevert(bytes("MockToken: allowance"));
        router.swap(address(usdc), address(eurc), 100e6, 1, legs, user, block.timestamp);
        assertEq(usdc.balanceOf(user), START);
    }

    /// The router only ever pulls from msg.sender: another user's approval is useless to a caller.
    function test_CallerCannotUseSomeoneElsesApproval() public {
        FlowFiSplitRouter.Leg[] memory legs = _one(_approveLeg(kyber, 100e6, 100e6, 90e6));
        vm.prank(attacker);
        vm.expectRevert(bytes("MockToken: allowance"));
        router.swap(address(usdc), address(eurc), 100e6, 0, legs, attacker, block.timestamp);
        assertEq(usdc.balanceOf(user), START);
    }

    function test_Revert_Reentrancy() public {
        ReentrantDex evil = new ReentrantDex();
        vm.prank(owner);
        router.setAllowed(address(evil), address(evil), true);
        FlowFiSplitRouter.Leg[] memory inner = _one(_approveLeg(kyber, 1e6, 1e6, 1e6));
        evil.setPayload(
            abi.encodeCall(router.swap, (address(usdc), address(eurc), 1e6, 0, inner, address(evil), block.timestamp))
        );
        FlowFiSplitRouter.Leg[] memory legs = _one(
            FlowFiSplitRouter.Leg(
                address(evil), address(evil), 100e6, abi.encodeCall(ReentrantDex.attack, ()), FlowFiSplitRouter.LegMode.Approve
            )
        );
        vm.prank(user);
        vm.expectRevert(ReentrancyGuard.ReentrancyGuardReentrantCall.selector);
        router.swap(address(usdc), address(eurc), 100e6, 0, legs, user, block.timestamp);
    }

    function test_Revert_FalseReturningInputToken() public {
        FalseReturnToken bad = new FalseReturnToken();
        FlowFiSplitRouter.Leg[] memory legs = _one(_approveLeg(kyber, address(bad), address(eurc), 1e18, 1e18, 1e6));
        vm.prank(user);
        vm.expectRevert(abi.encodeWithSelector(SafeERC20.SafeERC20FailedOperation.selector, address(bad)));
        router.swap(address(bad), address(eurc), 1e18, 1, legs, user, block.timestamp);
    }

    // ---------------------------------------------------------------- successful swaps

    function test_Swap_SingleApproveLeg() public {
        FlowFiSplitRouter.Leg[] memory legs = _one(_approveLeg(kyber, 100e6, 100e6, 92e6));
        vm.expectEmit(true, true, true, true, address(router));
        emit SplitSwap(user, address(usdc), address(eurc), 100e6, 92e6, 1, user);
        uint256 out = _swap(legs, 100e6, 92e6);
        assertEq(out, 92e6);
        assertEq(eurc.balanceOf(user), 92e6);
        assertEq(usdc.balanceOf(user), START - 100e6);
        _assertRouterClean();
    }

    function test_Swap_SingleTransferLegWithSweep() public {
        // Uniswap-style: spends 70 of the 100 sent, sweeps 30 back; the router refunds them.
        FlowFiSplitRouter.Leg[] memory legs = _one(_transferLeg(100e6, 70e6, 64e6, true));
        uint256 out = _swap(legs, 100e6, 64e6);
        assertEq(out, 64e6);
        assertEq(eurc.balanceOf(user), 64e6);
        assertEq(usdc.balanceOf(user), START - 70e6);
        assertEq(usdc.balanceOf(address(uni)), 0);
        _assertRouterClean();
    }

    /// Documented behaviour: without a sweep, unused Transfer-mode input stays with the target.
    /// FlowFi's app always appends the Universal Router SWEEP command (flowfiRouteCore.ts).
    function test_Swap_TransferLegWithoutSweepLeavesUnusedAtTarget() public {
        FlowFiSplitRouter.Leg[] memory legs = _one(_transferLeg(100e6, 70e6, 64e6, false));
        _swap(legs, 100e6, 64e6);
        assertEq(usdc.balanceOf(user), START - 100e6);
        assertEq(usdc.balanceOf(address(uni)), 30e6);
        _assertRouterClean();
    }

    function test_Swap_FourLegsMixedWithRefundAndThirdPartyRecipient() public {
        FlowFiSplitRouter.Leg[] memory legs = new FlowFiSplitRouter.Leg[](4);
        legs[0] = _approveLeg(kyber, 400e6, 400e6, 370e6);
        legs[1] = _approveLeg(de1, 300e6, 250e6, 230e6); // uses 250 of 300
        legs[2] = _transferLeg(200e6, 150e6, 140e6, true); // uses 150 of 200, sweeps 50 back
        legs[3] = _approveLeg(kyber, 100e6, 100e6, 93e6);

        vm.expectEmit(true, true, true, true, address(router));
        emit SplitSwap(user, address(usdc), address(eurc), 1000e6, 833e6, 4, friend);
        vm.prank(user);
        uint256 out = router.swap(address(usdc), address(eurc), 1000e6, 833e6, legs, friend, block.timestamp);

        assertEq(out, 833e6);
        assertEq(eurc.balanceOf(friend), 833e6, "recipient output");
        assertEq(eurc.balanceOf(user), 0, "caller got output");
        assertEq(usdc.balanceOf(user), START - 900e6, "caller refund"); // 100 unused refunded to the caller
        _assertRouterClean();
    }

    function test_Swap_NoReturnInputToken() public {
        NoReturnToken usdt = new NoReturnToken();
        usdt.mint(user, 1000e6);
        vm.prank(user);
        usdt.approve(address(router), type(uint256).max);
        FlowFiSplitRouter.Leg[] memory legs = _one(_approveLeg(kyber, address(usdt), address(eurc), 100e6, 80e6, 75e6));
        vm.prank(user);
        uint256 out = router.swap(address(usdt), address(eurc), 100e6, 75e6, legs, user, block.timestamp);
        assertEq(out, 75e6);
        assertEq(usdt.balanceOf(user), 920e6); // 20 unused refunded
        assertEq(usdt.balanceOf(address(router)), 0);
        assertEq(usdt.allowance(address(router), address(kyber)), 0);
    }

    /// Tokens someone sent to the router earlier are never counted as output or refunded.
    function test_Swap_PreExistingBalancesAreIgnored() public {
        usdc.mint(address(router), 7e6);
        eurc.mint(address(router), 5e6);
        FlowFiSplitRouter.Leg[] memory legs = _one(_approveLeg(kyber, 100e6, 90e6, 80e6));
        uint256 out = _swap(legs, 100e6, 80e6);
        assertEq(out, 80e6);
        assertEq(eurc.balanceOf(user), 80e6);
        assertEq(usdc.balanceOf(user), START - 90e6);
        assertEq(usdc.balanceOf(address(router)), 7e6);
        assertEq(eurc.balanceOf(address(router)), 5e6);
    }

    // ---------------------------------------------------------------- fuzz

    /// Random 1-4 leg splits, random modes, random partial use: the user always gets exactly what
    /// the legs paid, gets every unused unit back, and the router keeps nothing and no allowance.
    function testFuzz_SplitSwapConservesFunds(uint256 amountIn, uint8 legCountSeed, uint256 seed) public {
        uint256 n = bound(legCountSeed, 1, 4);
        amountIn = bound(amountIn, n, START);

        FlowFiSplitRouter.Leg[] memory legs = new FlowFiSplitRouter.Leg[](n);
        uint256 remaining = amountIn;
        uint256 used;
        uint256 paid;
        for (uint256 i; i < n; ++i) {
            uint256 r = uint256(keccak256(abi.encode(seed, i)));
            uint256 budget = i == n - 1 ? remaining : bound(r, 1, remaining - (n - 1 - i));
            remaining -= budget;
            uint256 spend = bound(r >> 64, 0, budget);
            uint256 out = bound(r >> 128, i == 0 ? 1 : 0, 1e30);
            uint256 mode = (r >> 200) % 3;
            if (mode == 2) {
                legs[i] = _transferLeg(budget, spend, out, true);
            } else {
                legs[i] = _approveLeg(mode == 0 ? kyber : de1, budget, spend, out);
            }
            used += spend;
            paid += out;
        }

        address recipient = seed % 2 == 0 ? user : friend;
        uint256 recipientBefore = eurc.balanceOf(recipient);
        vm.prank(user);
        uint256 got = router.swap(address(usdc), address(eurc), amountIn, paid, legs, recipient, block.timestamp);

        assertEq(got, paid, "return value");
        assertEq(eurc.balanceOf(recipient) - recipientBefore, paid, "recipient output");
        assertEq(usdc.balanceOf(user), START - used, "user paid more than the legs used");
        _assertRouterClean();
    }
}
