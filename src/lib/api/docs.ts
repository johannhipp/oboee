import { TEMPO_MODERATO_PATH_USD } from "../../../shared/domain/networks";
import {
  API_ROUTE_CONTRACT,
  type ApiOperationId,
} from "./contract";

export const DOCUMENTED_API_ROUTES = API_ROUTE_CONTRACT;

type RequestExample = {
  requiredFields: readonly string[];
  body: Record<string, string | string[]>;
};

export const API_REQUEST_EXAMPLES = {
  updateWallet: {
    requiredFields: ["walletAddress"],
    body: { walletAddress: "0x1111111111111111111111111111111111111111" },
  },
  createRfs: {
    requiredFields: [
      "title",
      "description",
      "scope",
      "tags",
      "fundingThresholdBaseUnits",
      "minimumContributionBaseUnits",
    ],
    body: {
      title: "Research request",
      description: "Public context",
      scope: "Bounded deliverable",
      tags: ["security"],
      fundingThresholdBaseUnits: "9000",
      minimumContributionBaseUnits: "1",
    },
  },
  fundRfs: {
    requiredFields: ["amount"],
    body: { amount: "0.003" },
  },
  submitSkill: {
    requiredFields: [
      "contentMarkdown",
      "summary",
      "tags",
      "purchasePriceBaseUnits",
    ],
    body: {
      contentMarkdown:
        "# Hardening Playbook\n\n## Detection\n1. Inspect edge headers\n2. Verify origin parity\n3. Apply rollback checks",
      summary: "Structured security mitigation playbook for edge desync.",
      tags: ["security"],
      purchasePriceBaseUnits: "5000",
    },
  },
  reviewRfs: {
    requiredFields: ["decision"],
    body: {
      decision: "approve",
    },
  },
} satisfies Partial<Record<ApiOperationId, RequestExample>>;

export const AGENT_OPERATION_IDS = [
  "listMarketplace",
  "getRfs",
  "getSkill",
  "fundRfs",
  "readSkillContent",
] as const satisfies readonly ApiOperationId[];

const API_OPERATION_PARAMETERS = {
  listMarketplace: [
    {
      name: "status",
      in: "query",
      required: false,
      schema: {
        type: "string",
        enum: ["open", "funded", "in_review", "published"],
      },
      description: "Filter listings by lifecycle status (cancelled excluded).",
    },
    {
      name: "q",
      in: "query",
      required: false,
      schema: { type: "string" },
      description: "Space-separated multi-term AND search query.",
    },
    {
      name: "tags",
      in: "query",
      required: false,
      schema: { type: "string" },
      description: "Comma-separated or repeated normalized tag slugs.",
    },
    {
      name: "authorId",
      in: "query",
      required: false,
      schema: { type: "string" },
      description: "Filter listings authored by a specific user ID.",
    },
    {
      name: "kind",
      in: "query",
      required: false,
      schema: { type: "string", enum: ["request", "skill"] },
      description: "Filter to requests or published skills.",
    },
    {
      name: "sort",
      in: "query",
      required: false,
      schema: {
        type: "string",
        enum: ["recent", "bounty", "nearly_funded", "popular"],
      },
      description: "Marketplace sort ordering.",
    },
    {
      name: "limit",
      in: "query",
      required: false,
      schema: { type: "integer", minimum: 1, maximum: 50 },
      description: "Bounded page size (1..50, default 24).",
    },
    {
      name: "cursor",
      in: "query",
      required: false,
      schema: { type: "string" },
      description: "Opaque pagination cursor returned as nextCursor (item:<id> or numeric offset).",
    },
  ],
  fundRfs: [
    {
      name: "X-Oboe-Payment-Binding",
      in: "header",
      required: false,
      schema: { type: "string" },
      description: "Optional HMAC-signed session binding token for attributing x402 payments to a signed-in user.",
    },
  ],
  readSkillContent: [
    {
      name: "X-Oboe-Access-Token",
      in: "header",
      required: false,
      schema: { type: "string" },
      description: "Receipt token minted on a prior anonymous purchase to re-read content without repaying.",
    },
    {
      name: "X-Oboe-Payment-Binding",
      in: "header",
      required: false,
      schema: { type: "string" },
      description: "Optional HMAC-signed session binding token for attributing x402 payments to a signed-in user.",
    },
  ],
} as const satisfies Partial<
  Record<
    ApiOperationId,
    readonly {
      name: string;
      in: "query" | "header";
      required: boolean;
      schema: Record<string, unknown>;
      description: string;
    }[]
  >
>;

const toOpenApiPath = (path: string) => path.replace(/\[([^\]]+)\]/g, "{$1}");

export const buildOpenApiSpec = (
  origin: string,
  mppCurrency: string = TEMPO_MODERATO_PATH_USD,
  enabledProtocols?: { mpp?: boolean; x402?: boolean },
) => {
  const mppEnabled = enabledProtocols?.mpp ?? true;
  const x402Enabled = enabledProtocols?.x402 ?? true;
  const paymentProtocols = [
    ...(mppEnabled ? (["mpp"] as const) : []),
    ...(x402Enabled ? (["x402"] as const) : []),
  ];
  const paths: Record<string, Record<string, unknown>> = {};

  for (const route of API_ROUTE_CONTRACT) {
    if (route.path.includes("[...all]")) {
      continue;
    }
    const openApiPath = toOpenApiPath(route.path);
    const method = route.method.toLowerCase();
    const pathParams = Array.from(route.path.matchAll(/\[([^\]]+)\]/g)).map(
      (match) => ({
        name: match[1],
        in: "path",
        required: true,
        schema: { type: "string" },
      }),
    );

    const extraParameters =
      route.operationId in API_OPERATION_PARAMETERS
        ? API_OPERATION_PARAMETERS[
            route.operationId as keyof typeof API_OPERATION_PARAMETERS
          ]
        : [];
    const parameters = [...pathParams, ...extraParameters];

    const example =
      route.operationId in API_REQUEST_EXAMPLES
        ? API_REQUEST_EXAMPLES[
            route.operationId as keyof typeof API_REQUEST_EXAMPLES
          ]
        : undefined;

    paths[openApiPath] ??= {};
    paths[openApiPath][method] = {
      operationId: route.operationId,
      summary: route.description,
      ...(parameters.length > 0 ? { parameters } : {}),
      ...(example
        ? {
            requestBody: {
              required: true,
              content: {
                "application/json": {
                  example: example.body,
                },
              },
            },
          }
        : {}),
      ...(route.payment !== "none"
        ? {
            "x-payment-protocols": paymentProtocols,
            ...(mppEnabled
              ? {
                  "x-payment-info": {
                    offers: [
                      {
                        amount: null,
                        currency: mppCurrency,
                        description:
                          route.operationId === "fundRfs"
                            ? "Dynamic contribution amount supplied in the request body."
                            : "Dynamic skill access price set by the skill owner.",
                        intent: "charge",
                        method: "tempo",
                      },
                    ],
                  },
                }
              : {}),
            responses: {
              "200": { description: "Verified result" },
              "402": {
                description:
                  "Payment required (returns WWW-Authenticate for MPP and PAYMENT-REQUIRED for x402)",
              },
              "409": { description: "Lifecycle, idempotency, or refund-due conflict" },
            },
          }
        : {
            responses: {
              "200": { description: "OK" },
              "201": { description: "Created" },
            },
          }),
    };
  }

  return {
    openapi: "3.1.0",
    info: {
      title: "Oboe Marketplace API",
      version: "1.0.0",
      description:
        "Crowdfunded agent skills marketplace supporting MPP and x402 HTTP 402 payments.",
    },
    "x-service-info": {
      categories: ["agent-tools", "marketplace"],
      docs: {
        homepage: origin,
        apiReference: `${origin}/docs`,
        llms: `${origin}/llms.txt`,
      },
    },
    servers: [{ url: origin }],
    paths,
  };
};
