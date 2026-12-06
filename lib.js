// Pump.fun Cantina audit harness — local bankrun environment.
// Loads the DEVNET (in-scope) program binaries and initializes a mainnet-like state.
const { start } = require("solana-bankrun");
const { BankrunProvider } = require("anchor-bankrun");
const anchor = require("@coral-xyz/anchor");
const { PublicKey, Keypair, SystemProgram, ComputeBudgetProgram, Transaction } = require("@solana/web3.js");
const spl = require("@solana/spl-token");
const fs = require("fs");
const path = require("path");

const ROOT = path.join(__dirname, "..");
const PUMP_ID = new PublicKey("6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P");
const FEES_ID = new PublicKey("pfeeUxB6jkeY1Hxd7CsFCAjcbHA9rWtchMGdZ6VojVZ");
const AMM_ID = new PublicKey("pAMMBay6oceH9fJKBRHGP5D4bD4sWpmSwMn52FMfXEA");
const MAYHEM_ID = new PublicKey("MAyhSmzXzV1pTf7LsNkrNwkWKTo4ougAJ1PPg47MD4e");
const WSOL = spl.NATIVE_MINT;
const BN = anchor.BN;

function pda(seeds, programId) {
  return PublicKey.findProgramAddressSync(seeds, programId)[0];
}
const ata = (owner, mint, tokenProgram) =>
  spl.getAssociatedTokenAddressSync(mint, owner, true, tokenProgram, spl.ASSOCIATED_TOKEN_PROGRAM_ID);

async function setup() {
  const { Clock } = require("solana-bankrun");
  const context = await start([], []);
  const client0 = context.banksClient;
  // Inject a BPF program at an exact address (bankrun's name-based loader is buggy in this build).
  const LOADER = new PublicKey("BPFLoaderUpgradeab1e11111111111111111111111");
  const injectProgram = (programId, file) => {
    const elf = fs.readFileSync(path.join(ROOT, "programs", file));
    const pdAddr = Keypair.generate().publicKey;
    const pdData = Buffer.alloc(45 + elf.length);
    pdData.writeUInt32LE(3, 0); pdData.writeBigUInt64LE(0n, 4); pdData[12] = 1;
    Keypair.generate().publicKey.toBuffer().copy(pdData, 13); elf.copy(pdData, 45);
    context.setAccount(pdAddr, { lamports: 100_000_000_000, data: pdData, owner: LOADER, executable: false });
    const progData = Buffer.alloc(36); progData.writeUInt32LE(2, 0); pdAddr.toBuffer().copy(progData, 4);
    context.setAccount(programId, { lamports: 10_000_000, data: progData, owner: LOADER, executable: true });
  };
  const NET = process.env.PUMP_NET || "devnet";
  injectProgram(PUMP_ID, `pump.${NET}.so`);
  injectProgram(FEES_ID, `pump_fees.${NET}.so`);
  injectProgram(AMM_ID, `pump_amm.${NET}.so`);
  injectProgram(MAYHEM_ID, "mayhem.devnet.so");
  injectProgram(new PublicKey("metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s"), "metaplex.devnet.so");
  // SPL Token is builtin in bankrun; inject Token-2022 / ATA only if not already executable.
  for (const [id, file] of [[spl.TOKEN_2022_PROGRAM_ID, "token_2022.devnet.so"], [spl.ASSOCIATED_TOKEN_PROGRAM_ID, "ata.devnet.so"]]) {
    const acc = await client0.getAccount(id);
    if (!acc || !acc.executable) injectProgram(id, file);
  }
  const clock0 = await client0.getClock();
  context.setClock(new Clock(1000n, clock0.epochStartTimestamp, clock0.epoch, clock0.leaderScheduleEpoch, 1735689600n));
  const provider = new BankrunProvider(context);
  anchor.setProvider(provider);
  const load = (n) => JSON.parse(fs.readFileSync(path.join(ROOT, "docs/idl", n), "utf8"));
  const pump = new anchor.Program(load("pump.json"), provider);
  const fees = new anchor.Program(load("pump_fees.json"), provider);
  const amm = new anchor.Program(load("pump_amm.json"), provider);

  const kp = () => Keypair.generate();
  const K = {
    admin: kp(), creator: kp(), user: kp(), user2: kp(), attacker: kp(),
    feeRecipients: Array.from({ length: 8 }, kp),
    buybackRecipients: Array.from({ length: 8 }, kp),
    reservedRecipients: Array.from({ length: 8 }, kp),
  };
  const client = context.banksClient;
  const fund = async (pubkey, sol) => {
    context.setAccount(pubkey, {
      lamports: sol * 1e9, data: Buffer.alloc(0), owner: SystemProgram.programId, executable: false,
    });
  };
  for (const k of [K.admin, K.creator, K.user, K.user2, K.attacker]) await fund(k.publicKey, 100000);
  for (const k of [...K.feeRecipients, ...K.buybackRecipients, ...K.reservedRecipients]) await fund(k.publicKey, 100);

  const cu = (n = 1_400_000) => ComputeBudgetProgram.setComputeUnitLimit({ units: n });

  // ---------- Craft AMM GlobalConfig (create_config needs a hardcoded admin key) ----------
  const ammGlobalConfig = pda([Buffer.from("global_config")], AMM_ID);
  {
    const data = await amm.coder.accounts.encode("globalConfig", {
      admin: K.admin.publicKey,
      lpFeeBasisPoints: new BN(20),
      protocolFeeBasisPoints: new BN(5),
      disableFlags: 0,
      protocolFeeRecipients: K.feeRecipients.map((k) => k.publicKey),
      coinCreatorFeeBasisPoints: new BN(30),
      adminSetCoinCreatorAuthority: K.admin.publicKey,
      whitelistPda: PublicKey.default,
      reservedFeeRecipient: K.reservedRecipients[0].publicKey,
      mayhemModeEnabled: false,
      reservedFeeRecipients: K.reservedRecipients.slice(0, 7).map((k) => k.publicKey),
      isCashbackEnabled: false,
      buybackFeeRecipients: K.buybackRecipients.map((k) => k.publicKey),
      buybackBasisPoints: new BN(5000),
      boostAuthority: K.admin.publicKey,
      boostEnabled: false,
      creatorFeeConfigurable: true,
      maxConfigurableCreatorFeeBps: new BN(10000),
    });
    const buf = Buffer.alloc(4096); data.copy(buf);
    context.setAccount(ammGlobalConfig, { lamports: 100_000_000, data: buf, owner: AMM_ID, executable: false });
  }

  // ---------- Craft FeeConfigs (initialize_fee_config needs hardcoded admin) ----------
  const feeTiers = [
    { marketCapLamportsThreshold: new BN(0), fees: { lpFeeBps: new BN(20), protocolFeeBps: new BN(95), creatorFeeBps: new BN(30) } },
    { marketCapLamportsThreshold: new BN("150000000000"), fees: { lpFeeBps: new BN(20), protocolFeeBps: new BN(60), creatorFeeBps: new BN(20) } },
    { marketCapLamportsThreshold: new BN("300000000000"), fees: { lpFeeBps: new BN(20), protocolFeeBps: new BN(30), creatorFeeBps: new BN(5) } },
  ];
  const flatFees = { lpFeeBps: new BN(20), protocolFeeBps: new BN(5), creatorFeeBps: new BN(30) };
  const craftFeeConfig = async (forProgram) => {
    const addr = pda([Buffer.from("fee_config"), forProgram.toBuffer()], FEES_ID);
    const [_, bump] = PublicKey.findProgramAddressSync([Buffer.from("fee_config"), forProgram.toBuffer()], FEES_ID);
    const data = await fees.coder.accounts.encode("feeConfig", {
      bump, admin: K.admin.publicKey, flatFees, feeTiers, stableFeeTiers: feeTiers, exoticFlatFees: flatFees,
    });
    const buf = Buffer.alloc(8192); data.copy(buf);
    context.setAccount(addr, { lamports: 100_000_000, data: buf, owner: FEES_ID, executable: false });
    return addr;
  };
  const pumpFeeConfig = await craftFeeConfig(PUMP_ID);
  const ammFeeConfig = await craftFeeConfig(AMM_ID);

  // ---------- Pump Global ----------
  const global = pda([Buffer.from("global")], PUMP_ID);
  await pump.methods.initialize().accounts({ global, user: K.admin.publicKey, systemProgram: SystemProgram.programId })
    .signers([K.admin]).rpc();
  const sortedRecipients = [...K.feeRecipients].sort((a, b) => Buffer.compare(a.publicKey.toBuffer(), b.publicKey.toBuffer()));
  await pump.methods.setParams(
    new BN("1073000000000000"), new BN("30000000000"), new BN("793100000000000"),
    new BN("1000000000000000"), new BN(100), K.admin.publicKey, true, new BN(15000001),
    new BN(30), K.admin.publicKey, K.admin.publicKey
  ).accounts({ global, authority: K.admin.publicKey })
    .remainingAccounts(sortedRecipients.map((k) => ({ pubkey: k.publicKey, isSigner: false, isWritable: false })))
    .signers([K.admin]).rpc();
  // buyback recipients + bps
  try {
    await pump.methods.updateBuybackConfig(new BN(5000))
      .accounts({ global, authority: K.admin.publicKey })
      .remainingAccounts(K.buybackRecipients.map((k) => ({ pubkey: k.publicKey, isSigner: false, isWritable: false })))
      .signers([K.admin]).rpc();
  } catch (e) { console.log("updateBuybackConfig:", String(e).slice(0, 200)); }
  try {
    await pump.methods.toggleCreateV2(true).accounts({ global, authority: K.admin.publicKey }).signers([K.admin]).rpc();
  } catch (e) { console.log("toggleCreateV2:", String(e).slice(0, 200)); }
  try {
    await pump.methods.updateCreatorFeeConfig(true, new BN(10000), new BN(1))
      .accounts({ global, authority: K.admin.publicKey }).signers([K.admin]).rpc();
  } catch (e) { console.log("updateCreatorFeeConfig:", String(e).slice(0, 200)); }
  try {
    await pump.methods.updateHolderRewardConfig(true, K.admin.publicKey)
      .accounts({ global, authority: K.admin.publicKey }).signers([K.admin]).rpc();
  } catch (e) { console.log("updateHolderRewardConfig:", String(e).slice(0, 200)); }

  // ---------- Fee program global ----------
  const feeProgramGlobal = pda([Buffer.from("fee-program-global")], FEES_ID);
  try {
    await fees.methods.initializeFeeProgramGlobal(K.admin.publicKey, 0, new BN(0))
      .accounts({ authority: K.admin.publicKey, pumpGlobal: global, feeProgramGlobal, systemProgram: SystemProgram.programId })
      .signers([K.admin]).rpc();
  } catch (e) { console.log("initializeFeeProgramGlobal:", String(e).slice(0, 300)); }

  // ---------- Craft GlobalVolumeAccumulator (created long ago in production) ----------
  const globalVolumeAccumulator = pda([Buffer.from("global_volume_accumulator")], PUMP_ID);
  {
    const now = 1735689600;
    const data = await pump.coder.accounts.encode("globalVolumeAccumulator", {
      startTime: new BN(now - 86400), endTime: new BN(now + 86400 * 30), secondsInADay: new BN(86400),
      mint: WSOL,
      totalTokenSupply: Array.from({ length: 30 }, () => new BN("1000000000000")),
      solVolumes: Array.from({ length: 30 }, () => new BN(0)),
    });
    const buf = Buffer.alloc(2048); data.copy(buf);
    context.setAccount(globalVolumeAccumulator, { lamports: 100_000_000, data: buf, owner: PUMP_ID, executable: false });
  }

  // ---------- Craft AMM GlobalVolumeAccumulator ----------
  const ammGlobalVolumeAccumulator = pda([Buffer.from("global_volume_accumulator")], AMM_ID);
  {
    const now = 1735689600;
    const data = await amm.coder.accounts.encode("globalVolumeAccumulator", {
      startTime: new BN(now - 86400), endTime: new BN(now + 86400 * 30), secondsInADay: new BN(86400),
      mint: WSOL,
      totalTokenSupply: Array.from({ length: 30 }, () => new BN("1000000000000")),
      solVolumes: Array.from({ length: 30 }, () => new BN(0)),
    });
    const buf = Buffer.alloc(2048); data.copy(buf);
    context.setAccount(ammGlobalVolumeAccumulator, { lamports: 100_000_000, data: buf, owner: AMM_ID, executable: false });
  }

  const H = {
    context, provider, client, pump, fees, amm, K, BN, cu,
    PUMP_ID, FEES_ID, AMM_ID, MAYHEM_ID, WSOL,
    global, ammGlobalConfig, pumpFeeConfig, ammFeeConfig, feeProgramGlobal, globalVolumeAccumulator, ammGlobalVolumeAccumulator,
    eventAuthority: (pid) => pda([Buffer.from("__event_authority")], pid),
    bondingCurve: (mint) => pda([Buffer.from("bonding-curve"), mint.toBuffer()], PUMP_ID),
    creatorVault: (creator) => pda([Buffer.from("creator-vault"), creator.toBuffer()], PUMP_ID),
    sharingConfig: (mint) => pda([Buffer.from("sharing-config"), mint.toBuffer()], FEES_ID),
    poolAuthority: (mint) => pda([Buffer.from("pool-authority"), mint.toBuffer()], PUMP_ID),
    pool: (index, creator, base, quote) => {
      const b = Buffer.alloc(2); b.writeUInt16LE(index);
      return pda([Buffer.from("pool"), b, creator.toBuffer(), base.toBuffer(), quote.toBuffer()], AMM_ID);
    },
    lpMint: (pool) => pda([Buffer.from("pool_lp_mint"), pool.toBuffer()], AMM_ID),
    coinCreatorVault: (cc) => pda([Buffer.from("creator_vault"), cc.toBuffer()], AMM_ID),
    userVolumeAccumulator: (pid, user) => pda([Buffer.from("user_volume_accumulator"), user.toBuffer()], pid),
    ata,
    setAccount: (pk, acct) => context.setAccount(pk, acct),
    async lamports(pk) { const a = await client.getAccount(pk); return a ? Number(a.lamports) : 0; },
    async tokenBal(addr) {
      const a = await client.getAccount(addr);
      if (!a) return 0n;
      return Buffer.from(a.data).readBigUInt64LE(64);
    },
    async send(tx, signers) {
      tx.recentBlockhash = (await client.getLatestBlockhash())[0];
      tx.feePayer = signers[0].publicKey;
      tx.sign(...signers);
      return client.processTransaction(tx);
    },
    async trySend(tx, signers) {
      try { const r = await H.send(tx, signers); return { ok: true, logs: r.logMessages }; }
      catch (e) {
        let logs = e.logMessages || [];
        if (!logs.length) {
          try {
            tx.recentBlockhash = (await client.getLatestBlockhash())[0];
            tx.feePayer = signers[0].publicKey; tx.sign(...signers);
            const sim = await client.simulateTransaction(tx);
            logs = sim.meta?.logMessages || [];
          } catch (_) {}
        }
        return { ok: false, err: String(e), logs };
      }
    },
    async ensureAta(owner, mint, tokenProgram = spl.TOKEN_2022_PROGRAM_ID, payer) {
      const addr = ata(owner, mint, tokenProgram);
      const exists = await client.getAccount(addr);
      if (!exists) {
        const ix = spl.createAssociatedTokenAccountIdempotentInstruction(
          (payer || K.admin).publicKey, addr, owner, mint, tokenProgram, spl.ASSOCIATED_TOKEN_PROGRAM_ID);
        await H.send(new Transaction().add(ix), [payer || K.admin]);
      }
      return addr;
    },
    async setClock(slot, ts) {
      const { Clock } = require("solana-bankrun");
      const c = await client.getClock();
      context.setClock(new Clock(BigInt(slot), c.epochStartTimestamp, c.epoch, c.leaderScheduleEpoch, BigInt(ts)));
    },
    // Create a coin via create_v2. opts: { creator, user (payer), mayhem, cashback, creatorFeeBps, holderReward, quoteMint, quoteTokenProgram, name }
    async makeCoin(opts = {}) {
      const creator = opts.creator || K.creator;
      const user = opts.user || creator;
      const mint = Keypair.generate();
      const bc = H.bondingCurve(mint.publicKey);
      const mayhemSolVault = pda([Buffer.from("sol-vault")], MAYHEM_ID);
      const accounts = {
        mint: mint.publicKey, mintAuthority: pda([Buffer.from("mint-authority")], PUMP_ID), bondingCurve: bc,
        associatedBondingCurve: ata(bc, mint.publicKey, spl.TOKEN_2022_PROGRAM_ID),
        global, user: user.publicKey, systemProgram: SystemProgram.programId,
        tokenProgram: spl.TOKEN_2022_PROGRAM_ID, associatedTokenProgram: spl.ASSOCIATED_TOKEN_PROGRAM_ID,
        mayhemProgramId: MAYHEM_ID, globalParams: pda([Buffer.from("global-params")], MAYHEM_ID),
        solVault: mayhemSolVault,
        mayhemState: pda([Buffer.from("mayhem-state"), mint.publicKey.toBuffer()], MAYHEM_ID),
        mayhemTokenVault: ata(mayhemSolVault, mint.publicKey, spl.TOKEN_2022_PROGRAM_ID),
      };
      const ix = await pump.methods.createV2(
        opts.name || "TestCoin", opts.symbol || "TEST", "https://example.com/t.json",
        creator.publicKey, !!opts.mayhem, { 0: !!opts.cashback }, { 0: new BN(opts.creatorFeeBps || 0) }, { 0: !!opts.holderReward }
      ).accounts(accounts).instruction();
      const r = await H.trySend(new Transaction().add(cu(), ix), [user, mint]);
      return { mint, bc, ok: r.ok, err: r.err, logs: r.logs, creator };
    },
    // v3 trade accounts (SOL-paired default)
    v3Accounts(mint, bc, user, userBaseAta, opts = {}) {
      const quoteMint = opts.quoteMint || WSOL;
      const quoteTokenProgram = opts.quoteTokenProgram || spl.TOKEN_PROGRAM_ID;
      return {
        global, baseMint: mint, quoteMint,
        baseTokenProgram: spl.TOKEN_2022_PROGRAM_ID, quoteTokenProgram,
        bondingCurve: bc, associatedBaseBondingCurve: ata(bc, mint, spl.TOKEN_2022_PROGRAM_ID),
        associatedQuoteBondingCurve: ata(bc, quoteMint, quoteTokenProgram),
        user, associatedBaseUser: userBaseAta, associatedQuoteUser: ata(user, quoteMint, quoteTokenProgram),
        userVolumeAccumulator: H.userVolumeAccumulator(PUMP_ID, user),
        feeConfig: pumpFeeConfig, buybackFeeRecipient: opts.buybackFeeRecipient || K.buybackRecipients[0].publicKey,
        systemProgram: SystemProgram.programId,
      };
    },
    async curveState(bc) { return pump.account.bondingCurve.fetch(bc); },
    async poolState(pool) { return amm.account.pool.fetch(pool); },
  };
  return H;
}

module.exports = { setup, pda, ata, BN, PUMP_ID, FEES_ID, AMM_ID, MAYHEM_ID, WSOL };
