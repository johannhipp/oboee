import { Challenge } from "mppx";
import { payment as mppPayment } from "mppx/nextjs";
import { afterEach, describe, expect, it, vi } from "vitest";

const originalEnv = { ...process.env };
const PATH_USD = "0x20c0000000000000000000000000000000000000";

const configureTestnet = () => {
  process.env.MPP_NETWORK = "tempo-moderato";
  process.env.MPP_RECIPIENT_ESCROW_ADDRESS =
    "0x1111111111111111111111111111111111111111";
  process.env.MPP_FUNDING_TOKEN_ADDRESS = PATH_USD;
  process.env.MPP_SECRET_KEY = "0123456789abcdef0123456789abcdef";
  process.env.OBOE_SERVER_COMMAND_SECRET =
    "abcdef0123456789abcdef0123456789";
};

afterEach(() => {
  process.env = { ...originalEnv };
  vi.resetModules();
});

describe("MPP testnet configuration", () => {
  it("fails closed when the network is not explicitly Tempo Moderato", async () => {
    configureTestnet();
    delete process.env.MPP_NETWORK;

    const { getMppx } = await import("./mpp");

    expect(() => getMppx()).toThrow('MPP_NETWORK must be "tempo-moderato"');
  });

  it("rejects absent, zero, or malformed payment configuration", async () => {
    configureTestnet();
    delete process.env.MPP_RECIPIENT_ESCROW_ADDRESS;
    let payment = await import("./mpp");
    expect(() => payment.getMppx()).toThrow("MPP_RECIPIENT_ESCROW_ADDRESS");

    vi.resetModules();
    configureTestnet();
    process.env.MPP_RECIPIENT_ESCROW_ADDRESS =
      "0x0000000000000000000000000000000000000000";
    payment = await import("./mpp");
    expect(() => payment.getMppx()).toThrow("nonzero");

    vi.resetModules();
    configureTestnet();
    delete process.env.MPP_SECRET_KEY;
    payment = await import("./mpp");
    expect(() => payment.getMppx()).toThrow("MPP_SECRET_KEY");
  });

  it("only accepts pathUSD for the MVP testnet", async () => {
    configureTestnet();
    process.env.MPP_FUNDING_TOKEN_ADDRESS =
      "0x2222222222222222222222222222222222222222";

    const { getMppx } = await import("./mpp");

    expect(() => getMppx()).toThrow("Moderato pathUSD");
  });

  it("creates a charge handler for explicit Moderato configuration", async () => {
    configureTestnet();

    const { getMppx, getMppxContext, getMppxContextOptional } = await import(
      "./mpp"
    );

    expect(getMppx().charge).toBeTypeOf("function");
    const first = getMppxContext("oboe.sh");
    const second = getMppxContext("oboe.sh");
    expect(first.instance).toBe(second.instance);
    expect(first.network).toMatchObject({
      caip2: "eip155:42431",
      currency: PATH_USD,
      testnet: true,
    });
    expect(getMppxContextOptional("oboe.sh")?.instance).toBe(first.instance);

    process.env.MPP_ENABLED = "false";
    expect(getMppxContextOptional("oboe.sh")).toBeNull();
  });

  it("fails closed when fee sponsorship is enabled without a valid key", async () => {
    configureTestnet();
    process.env.MPP_ENABLE_FEE_PAYER = "true";
    process.env.MPP_FEE_PAYER_PRIVATE_KEY = "not-a-private-key";

    const { getMppx } = await import("./mpp");

    expect(() => getMppx()).toThrow("MPP_FEE_PAYER_PRIVATE_KEY");
  });

  it("bounds fee sponsorship to the active token when enabled", async () => {
    configureTestnet();
    process.env.MPP_ENABLE_FEE_PAYER = "true";
    process.env.MPP_FEE_PAYER_PRIVATE_KEY = `0x${"11".repeat(32)}`;

    const { getMppx, TEMPO_MODERATO_CHAIN_ID } = await import("./mpp");
    const mppx = getMppx();
    const handler = mppPayment(mppx.charge, { amount: "0.001" }, () =>
      Response.json({ status: "ok" }),
    );
    const response = await handler(new Request("http://localhost/api/paid"));

    expect(response.status).toBe(402);
    expect(Challenge.fromResponse(response).request.methodDetails).toMatchObject({
      feePayer: true,
      chainId: TEMPO_MODERATO_CHAIN_ID,
    });
  });

  it("fails closed when server-to-Convex payment recording is not configured", async () => {
    configureTestnet();
    delete process.env.OBOE_SERVER_COMMAND_SECRET;

    const { getMppx } = await import("./mpp");

    expect(() => getMppx()).toThrow("OBOE_SERVER_COMMAND_SECRET");
  });

  it("issues a Moderato challenge bound to the browser principal", async () => {
    configureTestnet();
    const { getMppx, TEMPO_MODERATO_CHAIN_ID } = await import("./mpp");
    const mppx = getMppx();
    const handler = mppPayment(
      mppx.charge,
      {
        amount: "0.001",
        externalId: "browser-user-id",
      },
      () => Response.json({ status: "ok" }),
    );

    const response = await handler(new Request("http://localhost/api/paid"));
    const challenge = Challenge.fromResponse(response);

    expect(response.status).toBe(402);
    expect(challenge.request).toMatchObject({
      amount: "1000",
      currency: PATH_USD,
      externalId: "browser-user-id",
      methodDetails: { chainId: TEMPO_MODERATO_CHAIN_ID },
    });
  });

  it("requires explicit OBOE_MAINNET_CONFIRMED=true for mainnet and supports Tempo Mainnet when confirmed", async () => {
    process.env.OBOE_NETWORK_MODE = "mainnet";
    process.env.MPP_NETWORK = "tempo-mainnet";
    process.env.MPP_RECIPIENT_ESCROW_ADDRESS =
      "0x1111111111111111111111111111111111111111";
    process.env.MPP_FUNDING_TOKEN_ADDRESS =
      "0x20c000000000000000000000b9537d11c60e8b50";
    process.env.MPP_SECRET_KEY = "0123456789abcdef0123456789abcdef";
    process.env.OBOE_SERVER_COMMAND_SECRET =
      "abcdef0123456789abcdef0123456789";

    let mod = await import("./mpp");
    expect(() => mod.getMppx()).toThrow("OBOE_MAINNET_CONFIRMED=true");

    vi.resetModules();
    process.env.OBOE_MAINNET_CONFIRMED = "true";
    mod = await import("./mpp");
    expect(mod.getActiveMppNetworkInfo()).toMatchObject({
      mode: "mainnet",
      chainId: 4217,
      caip2: "eip155:4217",
      testnet: false,
    });
  });

  it("invalidates cached Mppx context when MPP_FEE_PAYER_PRIVATE_KEY rotates", async () => {
    configureTestnet();
    process.env.MPP_ENABLE_FEE_PAYER = "true";
    process.env.MPP_FEE_PAYER_PRIVATE_KEY = `0x${"11".repeat(32)}`;

    const { getMppxContext } = await import("./mpp");
    const first = getMppxContext("oboe.sh");

    process.env.MPP_FEE_PAYER_PRIVATE_KEY = `0x${"22".repeat(32)}`;
    const rotated = getMppxContext("oboe.sh");
    expect(rotated.instance).not.toBe(first.instance);
  });
});
