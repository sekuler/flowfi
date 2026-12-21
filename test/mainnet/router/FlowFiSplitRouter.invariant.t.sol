// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test, console2} from "forge-std/Test.sol";
import {FlowFiSplitRouter} from "../../../contracts/mainnet/FlowFiSplitRouter.sol";
import {MockToken} from "../mocks/MainnetMocks.sol";

/// Approve-mode DEX (KyberSwap / De¹ / LI.FI style) for the invariant run: pulls `pull` from the
/// caller and mints `out` to `to`, so it never runs out of output however long the run is.
contract MintingApproveDex {
    function swap(address tokenIn, address tokenOut, uint256 pull, uint256 out, address to) external {
        if (pull > 0) MockToken(tokenIn).transferFrom(msg.sender, address(0xdead), pull);
        if (out > 0) MockToken(tokenOut).mint(to, out);
    }
}

/// Transfer-mode DEX (Uniswap Universal Router style): spends `spend` of what it was sent, mints
/// `out` to `to` and, with `sweep`, returns its whole remaining input balance to `sweepTo`, like a
/// Universal Router SWEEP command.
contract MintingTransferDex {
    function execute(
        address tokenIn,
        address tokenOut,
        uint256 spend,
        uint256 out,
        address to,
        bool sweep,
        address sweepTo
    ) external {
        if (spend > 0) MockToken(tokenIn).transfer(address(0xdead), spend);
        if (out > 0) MockToken(tokenOut).mint(to, out);
        if (sweep) {
            uint256 left = MockToken(tokenIn).balanceOf(address(this));
            if (left > 0) MockToken(tokenIn).transfer(sweepTo, left);
        }
    }
}

/// Drives FlowFiSplitRouter with random sequences of swaps, admin changes, attacker calls and
/// unsolicited token transfers. Every action records whatever the router must never do; the
/// invariant contract below then checks those records and the router's state after each call.
contract SplitRouterHandler is Test {
    FlowFiSplitRouter public immutable router;
    MockToken public immutable usdc;
    MockToken public immutable eurc;
    address public immutable owner;
    address public immutable attacker;

    /// Allowlisted at deployment: two Approve-mode DEXes and one Transfer-mode DEX.
    MintingApproveDex public immutable kyber;
    MintingApproveDex public immutable de1;
    MintingTransferDex public immutable uni;
    /// Never allowlisted.
    MintingApproveDex public immutable rogueApprove;
    MintingTransferDex public immutable rogueTransfer;

    address[3] internal users;

    // ------------------------------------------------------------ records

    /// Tokens sent straight to the router (never through a swap); the router must hold exactly these.
    mapping(address token => uint256) public donated;

    uint256 public swapsTried;
    uint256 public swapsSucceeded;
    /// A swap that should have reverted went through, or one that should have succeeded reverted.
    uint256 public outcomeMismatches;
    /// A successful swap that paid less than the user's minimum, paid a different amount than it
    /// reported, or took more than amountIn from the caller.
    uint256 public accountingViolations;
    /// A successful swap while paused or through a target/spender the router hadn't allowlisted.
    uint256 public authorizationViolations;
    /// An admin function that worked for someone other than the owner.
    uint256 public unauthorizedAdminSuccesses;

    uint256 internal constant MAX_AMOUNT = 1e15;

    constructor(FlowFiSplitRouter router_, MockToken usdc_, MockToken eurc_, address owner_) {
        router = router_;
        usdc = usdc_;
        eurc = eurc_;
        owner = owner_;
        attacker = makeAddr("attacker");

        kyber = new MintingApproveDex();
        de1 = new MintingApproveDex();
        uni = new MintingTransferDex();
        rogueApprove = new MintingApproveDex();
        rogueTransfer = new MintingTransferDex();

        vm.startPrank(owner);
        router.setAllowed(address(kyber), address(kyber), true);
        router.setAllowed(address(de1), address(de1), true);
        router.setTransferAllowed(address(uni), true);
        vm.stopPrank();

        users = [makeAddr("user0"), makeAddr("user1"), makeAddr("user2")];
        for (uint256 i; i < users.length; ++i) {
            vm.startPrank(users[i]);
            usdc.approve(address(router), type(uint256).max);
            eurc.approve(address(router), type(uint256).max);
            vm.stopPrank();
        }
    }

    function dexList() external view returns (address[5] memory) {
        return [address(kyber), address(de1), address(uni), address(rogueApprove), address(rogueTransfer)];
    }

    // ------------------------------------------------------------ swaps

    struct SwapCase {
        address user;
        address recipient;
        MockToken tin;
        MockToken tout;
        uint256 amountIn;
        uint256 minOut;
        uint256 quotedOut;
        bool allAuthorized;
    }

    /// A random swap of 1-4 legs mixing Approve and Transfer DEXes (allowlisted or not), partial
    /// spends, Transfer legs with and without a sweep, and a random minimum output.
    function swap(
        uint256 userSeed,
        uint256 recipientSeed,
        bool usdcIn,
        uint256 amountIn,
        uint256 legSeed,
        uint256 spendSeed,
        uint256 outSeed,
        uint256 minSeed
    ) external {
        uint256 nLegs = bound(legSeed, 1, 4);
        SwapCase memory c;
        c.user = users[userSeed % users.length];
        c.recipient = recipientSeed % 4 == 3 ? makeAddr("recipient") : users[recipientSeed % users.length];
        (c.tin, c.tout) = usdcIn ? (usdc, eurc) : (eurc, usdc);
        c.amountIn = bound(amountIn, nLegs, MAX_AMOUNT);
        c.allAuthorized = !router.paused();

        FlowFiSplitRouter.Leg[] memory legs = _legs(c, nLegs, legSeed, spendSeed, outSeed);
        c.minOut = bound(minSeed, 0, c.quotedOut + c.quotedOut / 10 + 1);
        bool expectSuccess = c.allAuthorized && c.quotedOut > 0 && c.quotedOut >= c.minOut;

        c.tin.mint(c.user, c.amountIn);
        uint256 userInBefore = c.tin.balanceOf(c.user);
        uint256 recipientOutBefore = c.tout.balanceOf(c.recipient);

        ++swapsTried;
        vm.prank(c.user);
        try router.swap(
            address(c.tin), address(c.tout), c.amountIn, c.minOut, legs, c.recipient, block.timestamp
        ) returns (
            uint256 amountOut
        ) {
            ++swapsSucceeded;
            if (!expectSuccess) ++outcomeMismatches;
            if (!c.allAuthorized) ++authorizationViolations;
            uint256 received = c.tout.balanceOf(c.recipient) - recipientOutBefore;
            uint256 userInAfter = c.tin.balanceOf(c.user);
            // The router pays exactly what it reports, at least the minimum, and never takes
            // more than amountIn from the caller (unused input only ever comes back).
            if (received != amountOut || amountOut < c.minOut || amountOut != c.quotedOut) ++accountingViolations;
            if (userInAfter + c.amountIn < userInBefore) ++accountingViolations;
        } catch {
            if (expectSuccess) ++outcomeMismatches;
        }
    }

    function _legs(SwapCase memory c, uint256 nLegs, uint256 legSeed, uint256 spendSeed, uint256 outSeed)
        internal
        returns (FlowFiSplitRouter.Leg[] memory legs)
    {
        legs = new FlowFiSplitRouter.Leg[](nLegs);
        uint256 remaining = c.amountIn;
        for (uint256 i; i < nLegs; ++i) {
            uint256 budget = i == nLegs - 1
                ? remaining
                : bound(uint256(keccak256(abi.encode(legSeed, i))), 1, remaining - (nLegs - 1 - i));
            remaining -= budget;
            uint256 spend = bound(uint256(keccak256(abi.encode(spendSeed, i))), 0, budget);
            uint256 out = bound(uint256(keccak256(abi.encode(outSeed, i))), 0, MAX_AMOUNT);
            c.quotedOut += out;
            uint256 kind = uint256(keccak256(abi.encode(legSeed, "kind", i))) % 20;
            legs[i] = _leg(c, kind, budget, spend, out);
        }
    }

    function _leg(SwapCase memory c, uint256 kind, uint256 budget, uint256 spend, uint256 out)
        internal
        returns (FlowFiSplitRouter.Leg memory leg)
    {
        address tin = address(c.tin);
        address tout = address(c.tout);
        // Of 20: kyber 7, de1 6, rogue Approve DEX 1, uni with sweep 4, uni without sweep 1, rogue Transfer target 1.
        if (kind < 14) {
            // Approve mode: kyber, de1 or (rarely) a DEX that was never allowlisted.
            MintingApproveDex dex = kind < 7 ? kyber : kind < 13 ? de1 : rogueApprove;
            if (!router.allowed(address(dex), address(dex))) c.allAuthorized = false;
            leg = FlowFiSplitRouter.Leg({
                target: address(dex),
                spender: address(dex),
                amountIn: budget,
                data: abi.encodeCall(MintingApproveDex.swap, (tin, tout, spend, out, address(router))),
                mode: FlowFiSplitRouter.LegMode.Approve
            });
        } else {
            // Transfer mode: uni (with or without a sweep) or (rarely) a target never transfer-allowlisted.
            MintingTransferDex dex = kind < 19 ? uni : rogueTransfer;
            if (!router.transferAllowed(address(dex))) c.allAuthorized = false;
            bool sweep = kind != 18;
            leg = FlowFiSplitRouter.Leg({
                target: address(dex),
                spender: address(dex),
                amountIn: budget,
                data: abi.encodeCall(
                    MintingTransferDex.execute, (tin, tout, spend, out, address(router), sweep, address(router))
                ),
                mode: FlowFiSplitRouter.LegMode.Transfer
            });
        }
    }

    // ------------------------------------------------------------ owner

    /// Pauses about one time in five and unpauses otherwise, so most of a run has swaps going through.
    function ownerSetPaused(uint256 seed) external {
        bool p = seed % 5 == 0;
        bool paused = router.paused();
        if (p == paused) return;
        vm.prank(owner);
        if (p) router.pause();
        else router.unpause();
    }

    /// Removes a DEX about one time in four and adds it otherwise; the two rogue DEXes can be added too.
    function ownerSetAllowed(uint256 dexSeed, uint256 flagSeed) external {
        bool allowed_ = flagSeed % 4 != 0;
        address[5] memory d = this.dexList();
        address dex = d[dexSeed % 5];
        vm.prank(owner);
        if (dexSeed % 5 == 2 || dexSeed % 5 == 4) router.setTransferAllowed(dex, allowed_);
        else router.setAllowed(dex, dex, allowed_);
    }

    // ------------------------------------------------------------ attacker

    /// Someone other than the owner tries every admin function.
    function attackerAdmin(uint256 which, address target, bool flag) external {
        vm.startPrank(attacker);
        bool ok;
        uint256 w = which % 7;
        if (w == 0) (ok,) = address(router).call(abi.encodeCall(router.pause, ()));
        else if (w == 1) (ok,) = address(router).call(abi.encodeCall(router.unpause, ()));
        else if (w == 2) (ok,) = address(router).call(abi.encodeCall(router.setAllowed, (target, target, flag)));
        else if (w == 3) (ok,) = address(router).call(abi.encodeCall(router.setTransferAllowed, (target, flag)));
        else if (w == 4) (ok,) = address(router).call(abi.encodeCall(router.transferOwnership, (attacker)));
        else if (w == 5) (ok,) = address(router).call(abi.encodeCall(router.acceptOwnership, ()));
        else (ok,) = address(router).call(abi.encodeCall(router.renounceOwnership, ()));
        vm.stopPrank();
        if (ok) ++unauthorizedAdminSuccesses;
    }

    // ------------------------------------------------------------ donations

    /// Tokens sent to the router directly, outside any swap. No swap may use or pay them out.
    function donate(bool usdcToken, uint256 amount) external {
        amount = bound(amount, 1, MAX_AMOUNT);
        MockToken t = usdcToken ? usdc : eurc;
        t.mint(address(router), amount);
        donated[address(t)] += amount;
    }
}

/// Properties of FlowFiSplitRouter that hold after any sequence of the handler's actions.
/// Profile "router" (solc 0.8.28, cancun, OpenZeppelin 5.7.0), as deployed on Arc Mainnet.
contract FlowFiSplitRouterInvariantTest is Test {
    FlowFiSplitRouter internal router;
    MockToken internal usdc;
    MockToken internal eurc;
    SplitRouterHandler internal handler;
    address internal owner = makeAddr("owner");

    function setUp() public {
        router = new FlowFiSplitRouter(owner);
        usdc = new MockToken("USD Coin", "USDC", 6);
        eurc = new MockToken("Euro Coin", "EURC", 6);
        handler = new SplitRouterHandler(router, usdc, eurc, owner);

        bytes4[] memory selectors = new bytes4[](6);
        selectors[0] = SplitRouterHandler.swap.selector;
        selectors[1] = SplitRouterHandler.swap.selector; // swaps are drawn twice as often
        selectors[2] = SplitRouterHandler.ownerSetPaused.selector;
        selectors[3] = SplitRouterHandler.ownerSetAllowed.selector;
        selectors[4] = SplitRouterHandler.attackerAdmin.selector;
        selectors[5] = SplitRouterHandler.donate.selector;
        targetSelector(FuzzSelector({addr: address(handler), selectors: selectors}));
        targetContract(address(handler));
    }

    /// The router never keeps any part of a swap: it holds exactly the tokens sent to it directly.
    function invariant_RouterHoldsOnlyDonations() public view {
        assertEq(usdc.balanceOf(address(router)), handler.donated(address(usdc)), "router kept or paid out USDC");
        assertEq(eurc.balanceOf(address(router)), handler.donated(address(eurc)), "router kept or paid out EURC");
    }

    /// No approval the router grants outlives a swap.
    function invariant_NoAllowanceLeft() public view {
        address[5] memory dexes = handler.dexList();
        for (uint256 i; i < dexes.length; ++i) {
            assertEq(usdc.allowance(address(router), dexes[i]), 0, "USDC allowance left");
            assertEq(eurc.allowance(address(router), dexes[i]), 0, "EURC allowance left");
        }
    }

    /// Every successful swap paid the recipient exactly what it reported, at least the minimum,
    /// and never took more than amountIn from the caller.
    function invariant_SwapAccounting() public view {
        assertEq(handler.accountingViolations(), 0, "swap accounting broken");
    }

    /// A swap succeeds exactly when it should: never while paused, never through a target the
    /// owner hasn't allowlisted, never below the minimum or with zero output.
    function invariant_SwapOutcomes() public view {
        assertEq(handler.authorizationViolations(), 0, "swap ran while paused or through a non-allowlisted target");
        assertEq(handler.outcomeMismatches(), 0, "swap outcome differs from the rules");
    }

    /// Only the owner can pause, change the allowlists or move ownership; the owner never changes.
    function invariant_OnlyOwnerAdministers() public view {
        assertEq(handler.unauthorizedAdminSuccesses(), 0, "admin function worked for a non-owner");
        assertEq(router.owner(), owner, "owner changed");
        assertEq(router.pendingOwner(), address(0), "pending owner set");
    }

    /// How many swaps each run tried and how many went through (shown with -vvv).
    function afterInvariant() public view {
        assertGt(handler.swapsTried(), 0, "no swap was tried in this run");
        console2.log("swaps tried / succeeded:", handler.swapsTried(), handler.swapsSucceeded());
    }
}
