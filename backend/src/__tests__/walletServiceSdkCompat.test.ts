import { describe, it, expect, vi, afterEach } from 'vitest';
import http from 'http';
import https from 'https';
import { PrivateKey, P2PKH, Transaction, Script, Spend } from '@bsv/sdk';
import WalletService from '../services/walletService';

// @bsv/sdk compatibility guard (chore/deps-bsv-dotenv). BSV is disabled
// (BSV_ENABLED=false), but walletService is the future real implementation
// and must keep working on the SDK version we ship. This runs sendSats end to
// end with no network: WhatsOnChain and ARC are answered by a fake fetch, the
// key is random and test-only, and nothing leaves the process.

const TARGET = PrivateKey.fromRandom().toPublicKey().toAddress('testnet');

function fakeNetwork(wallet: WalletService, fundingSats: number) {
  const address = wallet.getAddress();
  // A source transaction that pays `fundingSats` to the wallet's address.
  const source = new Transaction();
  source.addOutput({ lockingScript: new P2PKH().lock(address), satoshis: fundingSats });
  const sourceHex = source.toHex();
  const sourceTxid = source.id('hex');

  const calls: Array<{ url: string; method: string; body?: string }> = [];
  const fetchMock = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input);
    calls.push({ url, method: init?.method ?? 'GET', body: typeof init?.body === 'string' ? init.body : undefined });
    if (url.endsWith(`/address/${address}/unspent`)) {
      return new Response(JSON.stringify([{ tx_hash: sourceTxid, tx_pos: 0, value: fundingSats }]), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    if (url.endsWith(`/tx/${sourceTxid}/hex`)) {
      return new Response(sourceHex, { status: 200 });
    }
    if (url.startsWith('https://arc-testnet.taal.com')) {
      const raw = JSON.parse(String(init?.body ?? '{}')).rawTx as string;
      const txid = Transaction.fromHex(raw).id('hex');
      return new Response(JSON.stringify({ txid, txStatus: 'SEEN_ON_NETWORK', status: 200, title: 'OK' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    return new Response('not found', { status: 404 });
  });
  vi.stubGlobal('fetch', fetchMock);
  // Some SDK versions (1.x) send ARC requests through Node's own https module
  // rather than fetch. Refuse those so this test can never reach a network.
  for (const mod of [https, http]) {
    vi.spyOn(mod, 'request').mockImplementation(((...args: unknown[]) => {
      calls.push({ url: `blocked node ${mod === https ? 'https' : 'http'}: ${String(args[0])}`, method: 'BLOCKED' });
      throw new Error('network blocked in test');
    }) as never);
  }
  return { source, calls };
}

describe('walletService on the shipped @bsv/sdk', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('derives testnet and mainnet P2PKH addresses from a WIF', () => {
    const wif = PrivateKey.fromRandom().toWif();
    expect(new WalletService({ network: 'testnet', privateKey: wif }).getAddress()).toMatch(/^[mn]/);
    expect(new WalletService({ network: 'mainnet', privateKey: wif }).getAddress()).toMatch(/^1/);
    expect(new WalletService({ network: 'testnet', privateKey: wif }).getPrivateKeyWif()).toBe(wif);
  });

  it('sendSats builds, signs and broadcasts a valid payment with an OP_RETURN memo and change', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const wallet = new WalletService({ network: 'testnet', privateKey: PrivateKey.fromRandom().toWif() });
    const { source, calls } = fakeNetwork(wallet, 100_000);

    const result = await wallet.sendSats({ toAddress: TARGET, amountSats: 1_000, memo: 'MERKLE:abc123' });

    expect(result.error).toBeUndefined();
    expect(result.success).toBe(true);
    expect(result.fee).toBeGreaterThan(0);

    const tx = Transaction.fromHex(result.rawTx);
    expect(result.txid).toBe(tx.id('hex'));
    expect(tx.inputs).toHaveLength(1);

    // Payment, memo, change - in that order, change = funding - payment - fee.
    expect(tx.outputs).toHaveLength(3);
    expect(tx.outputs[0].satoshis).toBe(1_000);
    expect(tx.outputs[0].lockingScript.toHex()).toBe(new P2PKH().lock(TARGET).toHex());
    expect(tx.outputs[1].satoshis).toBe(0);
    expect(tx.outputs[1].lockingScript.toHex()).toBe(
      Script.fromASM(`OP_FALSE OP_RETURN ${Buffer.from('MERKLE:abc123', 'utf8').toString('hex')}`).toHex()
    );
    expect(tx.outputs[2].lockingScript.toHex()).toBe(new P2PKH().lock(wallet.getAddress()).toHex());
    expect(tx.outputs[2].satoshis).toBe(100_000 - 1_000 - result.fee);

    // The signature really unlocks the funding output (the SDK's own script
    // interpreter, the same check a node runs).
    const input = tx.inputs[0];
    const spend = new Spend({
      sourceTXID: source.id('hex'),
      sourceOutputIndex: input.sourceOutputIndex,
      sourceSatoshis: 100_000,
      lockingScript: source.outputs[0].lockingScript,
      transactionVersion: tx.version,
      otherInputs: [],
      outputs: tx.outputs,
      inputIndex: 0,
      unlockingScript: input.unlockingScript!,
      inputSequence: input.sequence ?? 0xffffffff,
      lockTime: tx.lockTime,
    });
    expect(spend.validate()).toBe(true);

    // Exactly one broadcast, to the testnet ARC endpoint, carrying this transaction.
    const arcCalls = calls.filter((c) => c.url.startsWith('https://arc-testnet.taal.com'));
    expect(arcCalls).toHaveLength(1);
    expect(arcCalls[0].method).toBe('POST');
  });

  it('reports insufficient funds without broadcasting', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const wallet = new WalletService({ network: 'testnet', privateKey: PrivateKey.fromRandom().toWif() });
    const { calls } = fakeNetwork(wallet, 500);

    const result = await wallet.sendSats({ toAddress: TARGET, amountSats: 1_000 });

    expect(result.success).toBe(false);
    expect(result.error).toMatch(/Insufficient funds/);
    expect(calls.some((c) => c.url.startsWith('https://arc'))).toBe(false);
  });
});
