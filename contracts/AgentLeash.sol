// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @title AgentLeash — on-chain leash for an autonomous payment agent.
///
/// The leash holds payout funds. The agent (a single EOA) can move them ONLY
/// through `pay`, and `pay` enforces — on-chain, not in agent code:
///   * a global STOP flag the owner can set at any time (the kill switch),
///   * a token allowlist,
///   * a recipient allowlist,
///   * a per-transaction cap per token,
///   * a per-UTC-day cap per token.
///
/// The owner can reconfigure everything and withdraw at any time, including
/// while stopped. The agent can never withdraw, reconfigure, or un-stop.
///
/// Design rule: don't trust the agent — read its leash.
interface IERC20 {
    function transfer(address to, uint256 amount) external returns (bool);
    function balanceOf(address account) external view returns (uint256);
}

contract AgentLeash {
    address public owner;
    address public agent;
    bool public stopped;

    mapping(address => bool) public tokenAllowed;
    mapping(address => bool) public recipientAllowed;
    mapping(address => uint256) public perTxCap; // base units of the token
    mapping(address => uint256) public dailyCap; // base units of the token
    mapping(address => mapping(uint256 => uint256)) public spentOnDay; // token => utcDay => amount

    event Paid(address indexed token, address indexed to, uint256 amount, uint256 utcDay);
    event StoppedSet(bool stopped);
    event AgentSet(address indexed agent);
    event TokenAllowedSet(address indexed token, bool allowed);
    event RecipientAllowedSet(address indexed recipient, bool allowed);
    event CapsSet(address indexed token, uint256 perTxCap, uint256 dailyCap);
    event Withdrawn(address indexed token, address indexed to, uint256 amount);
    event OwnershipTransferred(address indexed from, address indexed to);

    modifier onlyOwner() {
        require(msg.sender == owner, "not owner");
        _;
    }

    modifier onlyAgent() {
        require(msg.sender == agent, "not agent");
        _;
    }

    constructor(address agent_) {
        require(agent_ != address(0), "bad agent");
        owner = msg.sender;
        agent = agent_;
        emit AgentSet(agent_);
    }

    function utcToday() public view returns (uint256) {
        return block.timestamp / 86400;
    }

    /// @notice Pure check mirroring every rule `pay` enforces. Returns a
    /// machine-readable reason so the agent (and anyone else) can preflight.
    function checkPay(address token, address to, uint256 amount)
        public
        view
        returns (bool ok, string memory reason)
    {
        if (stopped) return (false, "STOPPED");
        if (!tokenAllowed[token]) return (false, "TOKEN_NOT_ALLOWED");
        if (!recipientAllowed[to]) return (false, "RECIPIENT_NOT_ALLOWED");
        if (amount == 0) return (false, "ZERO_AMOUNT");
        if (amount > perTxCap[token]) return (false, "OVER_PER_TX_CAP");
        if (spentOnDay[token][utcToday()] + amount > dailyCap[token]) {
            return (false, "OVER_DAILY_CAP");
        }
        if (IERC20(token).balanceOf(address(this)) < amount) {
            return (false, "INSUFFICIENT_LEASH_BALANCE");
        }
        return (true, "OK");
    }

    /// @notice The only way money leaves the leash at the agent's request.
    function pay(address token, address to, uint256 amount) external onlyAgent {
        (bool ok, string memory reason) = checkPay(token, to, amount);
        require(ok, reason);
        spentOnDay[token][utcToday()] += amount;
        require(IERC20(token).transfer(to, amount), "transfer failed");
        emit Paid(token, to, amount, utcToday());
    }

    // ---- owner controls ----

    function setStopped(bool stopped_) external onlyOwner {
        stopped = stopped_;
        emit StoppedSet(stopped_);
    }

    function setAgent(address agent_) external onlyOwner {
        require(agent_ != address(0), "bad agent");
        agent = agent_;
        emit AgentSet(agent_);
    }

    function setTokenAllowed(address token, bool allowed) external onlyOwner {
        tokenAllowed[token] = allowed;
        emit TokenAllowedSet(token, allowed);
    }

    function setRecipientAllowed(address recipient, bool allowed) external onlyOwner {
        recipientAllowed[recipient] = allowed;
        emit RecipientAllowedSet(recipient, allowed);
    }

    function setCaps(address token, uint256 perTxCap_, uint256 dailyCap_) external onlyOwner {
        require(dailyCap_ >= perTxCap_, "daily < per-tx");
        perTxCap[token] = perTxCap_;
        dailyCap[token] = dailyCap_;
        emit CapsSet(token, perTxCap_, dailyCap_);
    }

    /// @notice Owner fund recovery — works even while stopped.
    function withdraw(address token, address to, uint256 amount) external onlyOwner {
        require(IERC20(token).transfer(to, amount), "transfer failed");
        emit Withdrawn(token, to, amount);
    }

    function transferOwnership(address newOwner) external onlyOwner {
        require(newOwner != address(0), "bad owner");
        emit OwnershipTransferred(owner, newOwner);
        owner = newOwner;
    }
}
