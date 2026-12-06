// Account builders for pump/pump_amm instructions (explicit, no accountsPartial guessing).
const { PublicKey, SystemProgram } = require("@solana/web3.js");
const spl = require("@solana/spl-token");
const { pda, ata, PUMP_ID, FEES_ID, AMM_ID, WSOL } = require("./lib");

const T22 = spl.TOKEN_2022_PROGRAM_ID;
const TOK = spl.TOKEN_PROGRAM_ID;
const ATA_PROG = spl.ASSOCIATED_TOKEN_PROGRAM_ID;

function v2Accounts(H, mint, bc, user, creator, opts = {}) {
  const quoteMint = opts.quoteMint || WSOL;
  const quoteTokenProgram = opts.quoteTokenProgram || TOK;
  const feeRecipient = opts.feeRecipient || H.K.feeRecipients[0].publicKey;
  const buyback = opts.buybackFeeRecipient || H.K.buybackRecipients[0].publicKey;
  const creatorVault = H.creatorVault(creator);
  const uva = H.userVolumeAccumulator(PUMP_ID, user);
  return {
    global: H.global, baseMint: mint, quoteMint,
    baseTokenProgram: T22, quoteTokenProgram, associatedTokenProgram: ATA_PROG,
    feeRecipient, associatedQuoteFeeRecipient: ata(feeRecipient, quoteMint, quoteTokenProgram),
    buybackFeeRecipient: buyback, associatedQuoteBuybackFeeRecipient: ata(buyback, quoteMint, quoteTokenProgram),
    bondingCurve: bc, associatedBaseBondingCurve: ata(bc, mint, T22),
    associatedQuoteBondingCurve: ata(bc, quoteMint, quoteTokenProgram),
    user, associatedBaseUser: ata(user, mint, T22), associatedQuoteUser: ata(user, quoteMint, quoteTokenProgram),
    creatorVault, associatedCreatorVault: ata(creatorVault, quoteMint, quoteTokenProgram),
    sharingConfig: opts.sharingConfig || H.sharingConfig(mint),
    globalVolumeAccumulator: H.globalVolumeAccumulator,
    userVolumeAccumulator: uva, associatedUserVolumeAccumulator: ata(uva, quoteMint, quoteTokenProgram),
    feeConfig: opts.feeConfig || H.pumpFeeConfig, feeProgram: FEES_ID, systemProgram: SystemProgram.programId,
    eventAuthority: H.eventAuthority(PUMP_ID), program: PUMP_ID,
  };
}

function legacyBuyAccounts(H, mint, bc, user, creator, opts = {}) {
  return {
    global: H.global, feeRecipient: opts.feeRecipient || H.K.feeRecipients[0].publicKey, mint,
    bondingCurve: bc, associatedBondingCurve: ata(bc, mint, T22),
    associatedUser: ata(user, mint, T22), user, systemProgram: SystemProgram.programId,
    tokenProgram: T22, creatorVault: H.creatorVault(creator),
    eventAuthority: H.eventAuthority(PUMP_ID), program: PUMP_ID,
    globalVolumeAccumulator: H.globalVolumeAccumulator,
    userVolumeAccumulator: H.userVolumeAccumulator(PUMP_ID, user),
    feeConfig: opts.feeConfig || H.pumpFeeConfig, feeProgram: FEES_ID,
  };
}

function legacySellAccounts(H, mint, bc, user, creator, opts = {}) {
  return {
    global: H.global, feeRecipient: opts.feeRecipient || H.K.feeRecipients[0].publicKey, mint,
    bondingCurve: bc, associatedBondingCurve: ata(bc, mint, T22),
    associatedUser: ata(user, mint, T22), user, systemProgram: SystemProgram.programId,
    creatorVault: H.creatorVault(creator), tokenProgram: T22,
    eventAuthority: H.eventAuthority(PUMP_ID), program: PUMP_ID,
    feeConfig: opts.feeConfig || H.pumpFeeConfig, feeProgram: FEES_ID,
  };
}

function migrateAccounts(H, mint, bc, user, opts = {}) {
  const quoteMint = opts.quoteMint || WSOL;
  const quoteTokenProgram = opts.quoteTokenProgram || TOK;
  const poolAuthority = H.poolAuthority(mint);
  const pool = H.pool(0, poolAuthority, mint, quoteMint);
  const lpMint = H.lpMint(pool);
  return {
    global: H.global, withdrawAuthority: opts.withdrawAuthority || H.K.admin.publicKey,
    baseMint: mint, quoteMint, bondingCurve: bc,
    associatedBaseBondingCurve: ata(bc, mint, T22),
    associatedQuoteBondingCurve: ata(bc, quoteMint, quoteTokenProgram),
    user, systemProgram: SystemProgram.programId, pumpAmm: AMM_ID,
    pool, poolAuthority,
    poolAuthorityMintAccount: ata(poolAuthority, mint, T22),
    poolAuthorityQuoteAccount: ata(poolAuthority, quoteMint, quoteTokenProgram),
    ammGlobalConfig: H.ammGlobalConfig, lpMint,
    userPoolTokenAccount: ata(poolAuthority, lpMint, T22),
    poolBaseTokenAccount: ata(pool, mint, T22),
    poolQuoteTokenAccount: ata(pool, quoteMint, quoteTokenProgram),
    baseTokenProgram: T22, quoteTokenProgram, token2022Program: T22,
    associatedTokenProgram: ATA_PROG,
    pumpAmmEventAuthority: H.eventAuthority(AMM_ID),
    rent: new PublicKey("SysvarRent111111111111111111111111111111111"),
    eventAuthority: H.eventAuthority(PUMP_ID), program: PUMP_ID,
    _pool: pool, _lpMint: lpMint, _poolAuthority: poolAuthority,
  };
}

// AMM accounts
function ammPoolAccounts(H, pool, baseMint, quoteMint, opts = {}) {
  const quoteTokenProgram = opts.quoteTokenProgram || TOK;
  const lpMint = H.lpMint(pool);
  return {
    pool, baseMint, quoteMint, lpMint,
    poolBaseTokenAccount: ata(pool, baseMint, T22),
    poolQuoteTokenAccount: ata(pool, quoteMint, quoteTokenProgram),
    baseTokenProgram: T22, quoteTokenProgram,
  };
}

module.exports = { v2Accounts, legacyBuyAccounts, legacySellAccounts, migrateAccounts, ammPoolAccounts, T22, TOK, ATA_PROG };
