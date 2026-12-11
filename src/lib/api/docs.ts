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
      ...(pathParams.length > 0 ? { parameters: pathParams } : {}),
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
