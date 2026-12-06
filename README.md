# PoC — PumpSwap LP deposits create unbacked effective reserves (deposit-scaling phantom)

Cantina pump.fun bounty (Smart Contracts, devnet scope). Finding P2-2 (Low).
Second mutator of the boost invariant broken by the separately filed
`boost_buy_and_burn` finding — distinct root cause and fix, stated up front.

## Bug

On `deposit`, PumpSwap scales `virtual_quote_reserves` by the LP-supply
ratio (keeping per-LP effective reserves constant) but the boost backing
(boost vault balance) does not change, and the deposit itself is priced on
cash reserves (pool quote vault), not effective reserves. Effective reserves
therefore exceed total backing by `virtual × Δlp/lpSupply` after any deposit
into a boost pool: phantom reserves created by deposits, with no burns
involved. Sellers are priced on effective reserves and extract the phantom
from the pool's cash; the depositing LP bears the loss at withdraw.

## Proof (devnet binaries on bankrun, exact accounting)

`node p2_09c_deposit.js`:
- Boost pool post-migration: virtual = boostVault = 17,584,505,288,
  phantom = 0. Attacker buys 10 SOL of base.
- User deposits 50% of LP supply: quote paid 94,948,275,176 (= 50% of pool
  cash 189,916,440,955 — cash pricing confirmed; effective pricing would
  have charged ≈103.7 SOL), virtual 17,564,614,685 → 26,356,867,328,
  **phantom = +8,792,252,643 lamports**.
- Attacker sells: proceeds 10,052,177,500 on 10 SOL spent (net-positive).
- User withdraws: quote received 91,585,756,943 vs 94,948,275,176 paid —
  the depositor subsidised the extraction; phantom returns to ≈0.

`node p2_09d_attack.js` (wash proof): a single attacker doing
buy → deposit → sell → withdraw nets −529,216,436 lamports vs control
−527,099,125 (delta −2,117,311, slightly worse). The phantom a depositor
creates is paid for by that same depositor at withdraw; profit requires a
third party's deposit. Honest LPs depositing into boost pools leak value to
existing holders/sellers, bounded by boost size × deposit ratio. No
self-contained attacker profit → Low.

## Run

```
npm install
node p2_09c_deposit.js   # phantom creation + extraction + depositor loss
node p2_09d_attack.js    # combined-attack wash proof vs control
```

## Honest caveats

Requires a boost pool (boost enabled + allocation run). Devnet boost pools
are live (33,016 pools scanned 2026-12-07; boost pools carry virtual
≈583,150,126 lamports). Mainnet: no pool yet carries boost-sized virtual —
exposure starts when boost allocations run, same caveat as the filed boost
Medium. Triage may merge this with the filed boost finding (same invariant);
the mutator, root cause (deposit pricing/scaling mismatch vs missing
decrement in burn) and fix are distinct.

## Fix

Price deposits on effective reserves (quote in = effective share) so the
depositor funds the virtual claim they receive, or scale boost backing with
deposits.
