// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// Test doubles for the mainnet contract tests. They are written without OpenZeppelin on
/// purpose, so the only OpenZeppelin code under test is the one the deployed contracts use.

/// Plain ERC-20 with open minting.
contract MockToken {
    string public name;
    string public symbol;
    uint8 public immutable decimals;
    uint256 public totalSupply;
    mapping(address => uint256) public balanceOf;
    mapping(address => mapping(address => uint256)) public allowance;

    event Transfer(address indexed from, address indexed to, uint256 value);
    event Approval(address indexed owner, address indexed spender, uint256 value);

    constructor(string memory n, string memory s, uint8 d) {
        name = n;
        symbol = s;
        decimals = d;
    }

    function mint(address to, uint256 amount) external {
        totalSupply += amount;
        balanceOf[to] += amount;
        emit Transfer(address(0), to, amount);
    }

    function approve(address spender, uint256 amount) public virtual returns (bool) {
        allowance[msg.sender][spender] = amount;
        emit Approval(msg.sender, spender, amount);
        return true;
    }

    function transfer(address to, uint256 amount) public virtual returns (bool) {
        _move(msg.sender, to, amount);
        return true;
    }

    function transferFrom(address from, address to, uint256 amount) public virtual returns (bool) {
        _spend(from, amount);
        _move(from, to, amount);
        return true;
    }

    function _spend(address from, uint256 amount) internal {
        uint256 a = allowance[from][msg.sender];
        if (a != type(uint256).max) {
            require(a >= amount, "MockToken: allowance");
            allowance[from][msg.sender] = a - amount;
        }
    }

    function _move(address from, address to, uint256 amount) internal virtual {
        require(balanceOf[from] >= amount, "MockToken: balance");
        balanceOf[from] -= amount;
        balanceOf[to] += amount;
        emit Transfer(from, to, amount);
    }
}

/// Burns 1% of every transfer (fee-on-transfer).
contract FeeToken is MockToken {
    constructor() MockToken("Fee", "FEE", 18) {}

    function _move(address from, address to, uint256 amount) internal override {
        require(balanceOf[from] >= amount, "MockToken: balance");
        uint256 fee = amount / 100;
        balanceOf[from] -= amount;
        balanceOf[to] += amount - fee;
        totalSupply -= fee;
        emit Transfer(from, to, amount - fee);
    }
}

/// approve(spender, 0) silently keeps the old allowance (used to hit AllowanceNotCleared).
contract StickyAllowanceToken is MockToken {
    constructor() MockToken("Sticky", "STK", 18) {}

    function approve(address spender, uint256 amount) public override returns (bool) {
        if (amount == 0) return true;
        return super.approve(spender, amount);
    }
}

/// USDT-style token: transfer, transferFrom and approve return nothing.
contract NoReturnToken {
    mapping(address => uint256) public balanceOf;
    mapping(address => mapping(address => uint256)) public allowance;

    function mint(address to, uint256 amount) external {
        balanceOf[to] += amount;
    }

    function approve(address spender, uint256 amount) external {
        allowance[msg.sender][spender] = amount;
    }

    function transfer(address to, uint256 amount) external {
        require(balanceOf[msg.sender] >= amount, "NoReturn: balance");
        balanceOf[msg.sender] -= amount;
        balanceOf[to] += amount;
    }

    function transferFrom(address from, address to, uint256 amount) external {
        require(allowance[from][msg.sender] >= amount, "NoReturn: allowance");
        require(balanceOf[from] >= amount, "NoReturn: balance");
        allowance[from][msg.sender] -= amount;
        balanceOf[from] -= amount;
        balanceOf[to] += amount;
    }
}

/// Returns false instead of reverting on transfer/transferFrom.
contract FalseReturnToken is MockToken {
    constructor() MockToken("False", "FLS", 18) {}

    function transfer(address, uint256) public pure override returns (bool) {
        return false;
    }

    function transferFrom(address, address, uint256) public pure override returns (bool) {
        return false;
    }
}

interface IERC20Like {
    function balanceOf(address) external view returns (uint256);
}

/// Low-level token calls that, like real DEX routers, also accept tokens that return nothing.
library LooseToken {
    function send(address token, address to, uint256 amount) internal {
        (bool ok, bytes memory ret) = token.call(abi.encodeWithSignature("transfer(address,uint256)", to, amount));
        require(ok && (ret.length == 0 || abi.decode(ret, (bool))), "LooseToken: transfer");
    }

    function pull(address token, address from, address to, uint256 amount) internal {
        (bool ok, bytes memory ret) =
            token.call(abi.encodeWithSignature("transferFrom(address,address,uint256)", from, to, amount));
        if (!ok) {
            assembly ("memory-safe") {
                revert(add(ret, 0x20), mload(ret))
            }
        }
        require(ret.length == 0 || abi.decode(ret, (bool)), "LooseToken: transferFrom");
    }
}

/// Approve-mode DEX (KyberSwap / De¹ / LI.FI style): pulls from the caller with transferFrom
/// and pays the output, from its own pre-funded balance, to `to`.
contract MockApproveDex {
    function swap(address tokenIn, address tokenOut, uint256 pull, uint256 out, address to) external {
        if (pull > 0) LooseToken.pull(tokenIn, msg.sender, address(this), pull);
        if (out > 0) LooseToken.send(tokenOut, to, out);
    }

    function revertWithReason() external pure {
        revert("dex: no route");
    }

    function revertEmpty() external pure {
        revert();
    }
}

/// Transfer-mode DEX (Uniswap Universal Router style): swaps from its own balance, pays the
/// output to `to` and, if `sweep` is set, returns its unused input balance to `sweepTo`.
contract MockTransferDex {
    function execute(
        address tokenIn,
        address tokenOut,
        uint256 spend,
        uint256 out,
        address to,
        bool sweep,
        address sweepTo
    ) external {
        if (spend > 0) LooseToken.send(tokenIn, address(0xdead), spend);
        if (out > 0) LooseToken.send(tokenOut, to, out);
        if (sweep) {
            uint256 left = IERC20Like(tokenIn).balanceOf(address(this));
            if (left > 0) LooseToken.send(tokenIn, sweepTo, left);
        }
    }
}

/// Calls back into whatever contract called it, with calldata set beforehand.
contract ReentrantDex {
    bytes public payload;

    function setPayload(bytes calldata p) external {
        payload = p;
    }

    function attack() external {
        (bool ok, bytes memory ret) = msg.sender.call(payload);
        if (!ok) {
            assembly ("memory-safe") {
                revert(add(ret, 0x20), mload(ret))
            }
        }
    }
}
