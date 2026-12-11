import { createClient, type GenericCtx } from "@convex-dev/better-auth";
import { convex } from "@convex-dev/better-auth/plugins";
import { betterAuth } from "better-auth/minimal";

import authConfig from "./auth.config";
import { components } from "./_generated/api";
import type { DataModel } from "./_generated/dataModel";
import { getConvexSiteUrl, getTrustedAuthOrigins } from "./lib/env";

export const authComponent = createClient<DataModel>(components.betterAuth);

export const createAuth = (ctx: GenericCtx<DataModel>) => {
  const siteUrl = getConvexSiteUrl();
  const trustedOrigins = getTrustedAuthOrigins();

  const options = {
    database: authComponent.adapter(ctx),
    ...(siteUrl ? { baseURL: siteUrl } : {}),
    trustedOrigins,
    emailAndPassword: {
      enabled: true,
      requireEmailVerification: false,
    },
    plugins: [
      convex({
        authConfig,
      }),
    ],
  };

  return betterAuth(options);
};
